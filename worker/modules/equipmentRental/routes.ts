import {
  buildAssetAcquisitionJournalInput,
  type DepreciationMethod,
} from '../../../src/shared/fixedAssets/fixedAssetEngine.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildRentalDepositHoldJournalInput,
  buildRentalDepositRefundJournalInput,
  buildRentalMaintenanceJournalInput,
  buildRentalReturnSettlementJournalInput,
  computeConsumableLineMinor,
  computeDueReturnIso,
  computeLateReturnFeeMinor,
  computeRentalChargeMinor,
  EquipmentRentalDomainError,
  findAvailabilityConflicts,
  resolveEffectiveRentalPolicy,
  unitRateForEquipment,
} from '../../../src/shared/equipmentRental/engine.ts';
import type {
  RentalConditionGrade,
  RentalContractConsumableRecord,
  RentalContractRecord,
  RentalEquipmentRecord,
  RentalEquipmentStatus,
  RentalFixedAssetSummary,
  RentalInspectionRecord,
  RentalMaintenanceLogRecord,
  RentalMaintenanceStatus,
  RentalMaintenanceType,
  RentalMeterLogRecord,
  RentalMeterUnit,
  RentalPaymentMethod,
  RentalPolicyRuleKey,
  RentalPolicyRuleRecord,
  RentalRateUnit,
} from '../../../src/shared/equipmentRental/types.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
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
  issueSkuStockForOperation,
  issueSkuStockForOperations,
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
import type { WorkerModule } from '../registry.ts';

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function addDaysIsoDate(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return todayIsoDate();
  return new Date(ms + Math.max(0, Math.trunc(days)) * 86_400_000).toISOString().slice(0, 10);
}

function scopeRentalIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const op = (cleanText(operation, 160) || 'operation').replace(/[^a-zA-Z0-9:_-]/g, '_');
  const branch = (cleanText(branchId, 48) || 'main').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `rental:${op}:${branch}:${rawKey}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof EquipmentRentalDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const VALID_PAYMENT_METHODS = new Set<RentalPaymentMethod>(['mpesa', 'cash', 'bank', 'credit']);
function parsePaymentMethod(val: unknown, fallback: RentalPaymentMethod = 'mpesa'): RentalPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as RentalPaymentMethod;
  return VALID_PAYMENT_METHODS.has(s) ? s : fallback;
}

const VALID_RATE_UNITS = new Set<RentalRateUnit>(['HOUR', 'DAY', 'WEEK']);
function parseRateUnit(val: unknown, fallback: RentalRateUnit = 'DAY'): RentalRateUnit {
  const s = String(val || fallback).trim().toUpperCase() as RentalRateUnit;
  return VALID_RATE_UNITS.has(s) ? s : fallback;
}

const VALID_METER_UNITS = new Set<RentalMeterUnit>(['HOURS', 'CYCLES', 'KM', 'DAYS']);
function parseMeterUnit(val: unknown, fallback: RentalMeterUnit = 'HOURS'): RentalMeterUnit {
  const s = String(val || fallback).trim().toUpperCase() as RentalMeterUnit;
  return VALID_METER_UNITS.has(s) ? s : fallback;
}

const VALID_CONDITION_GRADES = new Set<RentalConditionGrade>([
  'EXCELLENT',
  'GOOD',
  'FAIR',
  'NEEDS_REPAIR',
]);
function parseConditionGrade(
  val: unknown,
  fallback: RentalConditionGrade = 'GOOD'
): RentalConditionGrade {
  const s = String(val || fallback).trim().toUpperCase() as RentalConditionGrade;
  return VALID_CONDITION_GRADES.has(s) ? s : fallback;
}

const VALID_EQUIP_STATUSES = new Set<RentalEquipmentStatus>([
  'AVAILABLE',
  'RESERVED',
  'RENTED_OUT',
  'MAINTENANCE',
  'RETIRED',
]);

const VALID_MAINT_TYPES = new Set<RentalMaintenanceType>([
  'PREVENTIVE',
  'REPAIR',
  'CALIBRATION',
  'INSPECTION',
]);

const VALID_MAINT_STATUSES = new Set<RentalMaintenanceStatus>([
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);

const VALID_POLICY_KEYS = new Set<RentalPolicyRuleKey>([
  'DEFAULT_RENTAL_TAX_TY_CD',
  'DEFAULT_DAMAGE_TAX_TY_CD',
  'DEFAULT_DEPOSIT_PCT_BPS',
  'LATE_FEE_PCT_PER_DAY_BPS',
  'MAINTENANCE_ALERT_LEAD_HOURS',
  'DEPOSIT_LIABILITY_ACCOUNT_CODE',
]);

async function ensureRentalCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['2310', 'Tool & Equipment Rental Deposits Held', 'LIABILITY', 'CREDIT', '2300', 'deposit'],
    ['4025', 'Tool & Equipment Hire Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['4027', 'Rental Damage, Cleaning & Late Fee Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['5235', 'Equipment Maintenance & Repairs Expense', 'EXPENSE', 'DEBIT', '5200', 'fixed_opex'],
  ];
  await runBatches(
    db,
    accts.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'tools_rental', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureRentalPolicySeeds(
  db: Env['DB'],
  businessId: string
): Promise<RentalPolicyRuleRecord[]> {
  const selectSql = `SELECT id, business_id, branch_id, rule_key, value_int, text_value,
            effective_from, effective_to, verification_status, active, notes,
            updated_by, created_at, updated_at
     FROM rental_policy_rules
     WHERE business_id = ? AND branch_id IN ('main', '*')
     ORDER BY effective_from DESC
     LIMIT 60`;
  const nowIso = new Date().toISOString();
  const defaults: Array<[string, RentalPolicyRuleKey, number, string | null, string]> = [
    [`rpol_tax_${businessId}`, 'DEFAULT_RENTAL_TAX_TY_CD', 0, 'B', 'Default VAT code for tool/equipment hire (verify tax status)'],
    [`rpol_dtax_${businessId}`, 'DEFAULT_DAMAGE_TAX_TY_CD', 0, 'B', 'Default VAT code for damage/cleaning/late fees (verify tax status)'],
    [`rpol_dep_${businessId}`, 'DEFAULT_DEPOSIT_PCT_BPS', 5000, null, 'Default refundable deposit ratio when equipment deposit is 0 (5000 bps = 50%, verify shop policy)'],
    [`rpol_late_${businessId}`, 'LATE_FEE_PCT_PER_DAY_BPS', 10000, null, 'Default daily late surcharge in bps of daily rate (10000 bps = 100%, verify shop policy)'],
    [`rpol_maint_${businessId}`, 'MAINTENANCE_ALERT_LEAD_HOURS', 25, null, 'Preventive service due-soon lead threshold in meter hours (verify per OEM manual)'],
    [`rpol_acct_${businessId}`, 'DEPOSIT_LIABILITY_ACCOUNT_CODE', 2310, '2310', 'Liability account holding refundable customer equipment deposits'],
  ];

  await runBatches(
    db,
    defaults.map(([id, ruleKey, valueInt, textVal, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO rental_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value,
            effective_from, effective_to, verification_status, active, notes, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(id, businessId, ruleKey, valueInt, textVal, notes, nowIso, nowIso)
    )
  ).catch(() => undefined);

  const reloaded = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<RentalPolicyRuleRecord>()
    .catch(() => ({ results: [] as RentalPolicyRuleRecord[] }));
  return reloaded.results || [];
}

async function loadTaxRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       ORDER BY effective_from DESC
       LIMIT 40`
    )
    .all<TaxRateRuleRow>()
    .catch(() => ({ results: [] as TaxRateRuleRow[] }));
  return res.results || [];
}

async function loadRentalPolicyRules(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  allowGlobalSeed: boolean
): Promise<RentalPolicyRuleRecord[]> {
  if (allowGlobalSeed) return ensureRentalPolicySeeds(db, businessId);
  const result = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value,
              effective_from, effective_to, verification_status, active, notes,
              updated_by, created_at, updated_at
       FROM rental_policy_rules
       WHERE business_id = ? AND branch_id IN (?, 'main', '*')
       ORDER BY effective_from DESC LIMIT 120`
    )
    .bind(businessId, branchId)
    .all<RentalPolicyRuleRecord>()
    .catch(() => ({ results: [] as RentalPolicyRuleRecord[] }));
  return result.results || [];
}

async function loadPolicyAndTax(
  db: Env['DB'],
  businessId: string,
  branchId: string | null = null,
  allowGlobalSeed = false
) {
  const [policies, taxRules] = await Promise.all([
    branchId ? loadRentalPolicyRules(db, businessId, branchId, allowGlobalSeed) : ensureRentalPolicySeeds(db, businessId),
    loadTaxRules(db),
  ]);
  return { policies, taxRules };
}

function normalizeFixedAssetSummary(raw: Record<string, unknown>): RentalFixedAssetSummary {
  const costMinor =
    Number(raw.cost_minor || 0) || Math.round(Number(raw.cost_kes || 0) * 100);
  const salvageMinor =
    Number(raw.salvage_value_minor || 0) || Math.round(Number(raw.salvage_value_kes || 0) * 100);
  const accumDepMinor =
    Number(raw.accumulated_dep_minor || 0) || Math.round(Number(raw.accumulated_dep_kes || 0) * 100);
  const carryingMinor =
    raw.carrying_amount_minor !== undefined && raw.carrying_amount_minor !== null
      ? Math.max(0, Math.trunc(Number(raw.carrying_amount_minor)))
      : Math.max(0, costMinor - accumDepMinor);
  return {
    id: String(raw.id),
    name: String(raw.name || ''),
    asset_code: (raw.asset_code as string | null) ?? null,
    serial_no: (raw.serial_no as string | null) ?? null,
    purchase_date: String(raw.purchase_date || ''),
    depreciation_method: String(raw.depreciation_method || 'STRAIGHT_LINE'),
    useful_life_months: Math.max(1, Math.trunc(Number(raw.useful_life_months || 48))),
    cost_minor: costMinor,
    salvage_value_minor: salvageMinor,
    accumulated_dep_minor: accumDepMinor,
    carrying_amount_minor: carryingMinor,
    last_depreciated_ym: (raw.last_depreciated_ym as string | null) ?? null,
    status: String(raw.status || 'ACTIVE'),
  };
}

function createFixedAssetStatements(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    assetId: string;
    assetCode: string;
    serialNo: string;
    name: string;
    assetCategory: string;
    purchaseDate: string;
    method: DepreciationMethod;
    usefulLifeMonths: number;
    costMinor: number;
    salvageMinor: number;
    fundingAccountCode: string;
    actorUid: string;
    idempotencyKey: string;
    nowIso: string;
    postJournal: boolean;
  }
): {
  statements: D1Statement[];
  summary: RentalFixedAssetSummary;
  journalInput: ReturnType<typeof buildAssetAcquisitionJournalInput> | null;
} {
  const journalInput = opts.postJournal && opts.costMinor > 0
    ? buildAssetAcquisitionJournalInput({
        business_id: opts.businessId,
        branch_id: opts.branchId,
        asset_id: opts.assetId,
        asset_name: opts.name,
        purchase_date: opts.purchaseDate,
        cost_minor: opts.costMinor,
        asset_account_code: '1500',
        funding_account_code: opts.fundingAccountCode || '1030',
        created_by: opts.actorUid,
        created_at: opts.nowIso,
      })
    : null;

  const insertAssetStmt = db
    .prepare(
      `INSERT INTO fixed_assets (
        id, business_id, branch_id, asset_code, serial_no, name, asset_category,
        category_id, location_id, purchase_date, in_service_date,
        depreciation_method, reducing_balance_rate_bps, total_estimated_units,
        units_produced_total, cost_kes, salvage_value_kes, useful_life_months,
        accumulated_dep_kes, cost_minor, salvage_value_minor, accumulated_dep_minor,
        net_revaluation_minor, revaluation_reserve_minor, impairment_loss_minor,
        carrying_amount_minor, tax_wdv_minor, asset_account_code, accum_dep_account_code,
        dep_expense_account_code, acquisition_journal_id, idempotency_key,
        last_depreciated_ym, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0, 0, 0, ?, ?, ?, 0, ?, ?, 0, 0, 0, 0, ?, ?, '1500', '1510', '5240', ?, ?, NULL, 'ACTIVE', ?, ?)`
    )
    .bind(
      opts.assetId,
      opts.businessId,
      opts.branchId,
      opts.assetCode,
      opts.serialNo,
      opts.name,
      opts.assetCategory || 'Rental Tools & Equipment',
      opts.purchaseDate,
      opts.purchaseDate,
      opts.method,
      opts.costMinor / 100,
      opts.salvageMinor / 100,
      opts.usefulLifeMonths,
      opts.costMinor,
      opts.salvageMinor,
      opts.costMinor,
      opts.costMinor,
      journalInput?.id ?? null,
      `fa_rent_${opts.idempotencyKey}`,
      opts.nowIso,
      opts.nowIso
    );

  const eventStmt = db
    .prepare(
      `INSERT INTO fixed_asset_events (
        id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
        amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
        reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
        idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, 'ACQUISITION', ?, ?, ?, 0, ?, 0, 0, NULL, ?, ?, ?, ?, ?)`
    )
    .bind(
      nextId('faev'),
      opts.businessId,
      opts.branchId,
      opts.assetId,
      opts.purchaseDate,
      periodYmFromDate(opts.purchaseDate),
      opts.costMinor,
      opts.costMinor,
      journalInput?.id ?? null,
      opts.postJournal
        ? `Capitalized from Equipment Register via ${opts.fundingAccountCode}`
        : 'Linked existing equipment unit to Fixed Assets Register',
      `ev_rent_acq:${opts.idempotencyKey}`,
      opts.actorUid,
      opts.nowIso
    );

  return {
    statements: [insertAssetStmt, eventStmt],
    journalInput,
    summary: {
      id: opts.assetId,
      name: opts.name,
      asset_code: opts.assetCode,
      serial_no: opts.serialNo,
      purchase_date: opts.purchaseDate,
      depreciation_method: opts.method,
      useful_life_months: opts.usefulLifeMonths,
      cost_minor: opts.costMinor,
      salvage_value_minor: opts.salvageMinor,
      accumulated_dep_minor: 0,
      carrying_amount_minor: opts.costMinor,
      last_depreciated_ym: null,
      status: 'ACTIVE',
    },
  };
}

export const equipmentRentalModule: WorkerModule = {
  name: 'equipment_rental',
  register(router) {
    // 1. Bootstrap (all bounded reads, runs in parallel)
    router.get('/api/v2/equipment-rental/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);

      await ensureRentalCoaAccounts(env.DB, businessId);
      const [
        { policies, taxRules },
        equipRes,
        contractRes,
        consumableRes,
        inspectionRes,
        meterRes,
        maintRes,
        faRes,
        skusRes,
        stockRes,
        branchRes,
      ] = await Promise.all([
        loadPolicyAndTax(env.DB, businessId, branchFilter, branchFilter === null),
        env.DB.prepare(
          `SELECT * FROM rental_equipment
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY created_at DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalEquipmentRecord>()
          .catch(() => ({ results: [] as RentalEquipmentRecord[] })),
        env.DB.prepare(
          `SELECT * FROM rental_contracts
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY start_at DESC, created_at DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalContractRecord>()
          .catch(() => ({ results: [] as RentalContractRecord[] })),
        env.DB.prepare(
          `SELECT * FROM rental_contract_consumables
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY created_at DESC
           LIMIT 250`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalContractConsumableRecord>()
          .catch(() => ({ results: [] as RentalContractConsumableRecord[] })),
        env.DB.prepare(
          `SELECT * FROM rental_inspections
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY inspected_at DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalInspectionRecord>()
          .catch(() => ({ results: [] as RentalInspectionRecord[] })),
        env.DB.prepare(
          `SELECT * FROM rental_meter_logs
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY recorded_at DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalMeterLogRecord>()
          .catch(() => ({ results: [] as RentalMeterLogRecord[] })),
        env.DB.prepare(
          `SELECT * FROM rental_maintenance_logs
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY scheduled_date DESC, created_at DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<RentalMaintenanceLogRecord>()
          .catch(() => ({ results: [] as RentalMaintenanceLogRecord[] })),
        env.DB.prepare(
          `SELECT id, name, asset_code, serial_no, purchase_date, depreciation_method,
                  useful_life_months, cost_minor, cost_kes, salvage_value_minor, salvage_value_kes,
                  accumulated_dep_minor, accumulated_dep_kes, carrying_amount_minor,
                  last_depreciated_ym, status
           FROM fixed_assets
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''}
           ORDER BY purchase_date DESC
           LIMIT 200`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, tax_ty_cd
           FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL
           ORDER BY name ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<{
            id: string;
            sku_code: string;
            name: string;
            category: string;
            unit: string;
            cost_price_minor: number;
            sell_price_minor: number;
            tax_ty_cd: string | null;
          }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT sku_id, branch_id, qty
           FROM vendor_stock_levels
           WHERE business_id = ?${branchFilter ? ' AND branch_id = ?' : ''} AND deleted_at IS NULL
           LIMIT 250`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<{ sku_id: string; branch_id: string; qty: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT id, name, code AS branch_code
           FROM branches
           WHERE business_id = ? AND active = 1${branchFilter ? ' AND id = ?' : ''}
           LIMIT 30`
        )
          .bind(businessId, ...(branchFilter ? [branchFilter] : []))
          .all<{ id: string; name: string; branch_code?: string }>()
          .catch(() => ({ results: [] })),
      ]);

      const stockBySku = new Map<string, number>();
      for (const s of stockRes.results || []) {
        stockBySku.set(s.sku_id, (stockBySku.get(s.sku_id) || 0) + Number(s.qty || 0));
      }

      const consumableSkus = (skusRes.results || []).map((s) => ({
        ...s,
        stock_qty: stockBySku.get(s.id) || 0,
      }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        policies,
        tax_rules: taxRules,
        equipment: equipRes.results || [],
        contracts: contractRes.results || [],
        consumables: consumableRes.results || [],
        inspections: inspectionRes.results || [],
        meter_logs: meterRes.results || [],
        maintenance_logs: maintRes.results || [],
        fixed_assets: (faRes.results || []).map(normalizeFixedAssetSummary),
        consumable_skus: consumableSkus,
        branches: branchRes.results || [],
      });
    });

    // 2. Policy rule upsert
    router.post('/api/v2/equipment-rental/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as RentalPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_POLICY_KEY', 'Unsupported rental policy rule_key.');
      }

      const valueInt = Math.max(0, Math.trunc(Number(body.value_int ?? 0)));
      const textVal = cleanText(body.text_value, 64);
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const notes = cleanText(body.notes, 240);
      const nowIso = new Date().toISOString();
      const requestedId = cleanText(body.id, 64);
      const idemRaw = requireIdempotencyKey(request, body);
      const idemOperation = `policy:${ruleKey}:${effectiveFrom}:${requestedId || 'effective'}`;
      const idempotencyKey = scopeRentalIdempotencyKey(idemOperation, branchId, idemRaw);

      const existingById = requestedId
        ? await env.DB.prepare('SELECT business_id, branch_id, rule_key, effective_from FROM rental_policy_rules WHERE id = ? LIMIT 1')
            .bind(requestedId)
            .first<{ business_id: string; branch_id: string; rule_key: RentalPolicyRuleKey; effective_from: string }>()
        : null;
      if (existingById && existingById.business_id !== businessId) {
        throw new GuardError(404, 'POLICY_NOT_FOUND', 'Rental policy rule not found.');
      }
      if (existingById && existingById.branch_id !== branchId) {
        try {
          resolveBranchId(ctx, existingById.branch_id);
        } catch {
          throw new GuardError(404, 'POLICY_NOT_FOUND', 'Rental policy rule not found.');
        }
        throw new GuardError(409, 'POLICY_ID_SCOPE_CONFLICT', 'Policy ID is already assigned to another branch.');
      }
      if (existingById && (existingById.rule_key !== ruleKey || existingById.effective_from !== effectiveFrom)) {
        throw new GuardError(409, 'POLICY_ID_SCOPE_CONFLICT', 'Policy ID is already assigned to another effective rule.');
      }

      const existingEffective = await env.DB.prepare(
        `SELECT id FROM rental_policy_rules
         WHERE business_id = ? AND branch_id = ? AND rule_key = ? AND effective_from = ? LIMIT 1`
      ).bind(businessId, branchId, ruleKey, effectiveFrom).first<{ id: string }>();
      if (requestedId && existingEffective && existingEffective.id !== requestedId) {
        throw new GuardError(409, 'POLICY_EFFECTIVE_DATE_CONFLICT', 'A policy already exists for this branch, rule and effective date.');
      }
      const id = requestedId || existingEffective?.id || nextId('rpol');

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const policy: RentalPolicyRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        text_value: textVal,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verStatus,
        active: 1,
        notes,
        updated_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, policy };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO rental_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value,
            effective_from, effective_to, verification_status, active, notes,
            updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            text_value = excluded.text_value,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          textVal,
          effectiveFrom,
          effectiveTo,
          verStatus,
          notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_policy_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 3. Create or update serialized rental equipment (with optional 1-click fixed asset capitalization)
    router.post('/api/v2/equipment-rental/equipment', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const reqId = cleanText(body.id, 64);
      const name = cleanText(body.name, 140);
      const serialNo = cleanText(body.serial_no, 80);
      if (!name || !serialNo) {
        throw new GuardError(400, 'MISSING_FIELDS', 'Equipment name and serial_no are required.');
      }

      const existing = reqId
        ? await env.DB
            .prepare('SELECT * FROM rental_equipment WHERE id = ? LIMIT 1')
            .bind(reqId)
            .first<RentalEquipmentRecord>()
        : null;
      if (existing && existing.business_id !== businessId) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Rental equipment unit not found.');
      }
      const branchId = resolveBranchId(ctx, body.branch_id || existing?.branch_id);
      if (existing && existing.branch_id !== branchId) {
        try {
          resolveBranchId(ctx, existing.branch_id);
        } catch {
          throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Rental equipment unit not found.');
        }
        throw new GuardError(409, 'EQUIPMENT_BRANCH_CONFLICT', 'Rental equipment cannot be reassigned between branches.');
      }
      requirePermission(ctx, 'inventory.adjust', branchId);
      if (cleanText(body.fixed_asset_id, 64) || body.create_fixed_asset === true) {
        requirePermission(ctx, 'ledger.post', branchId);
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `equipment:${reqId || 'create'}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      await ensureRentalCoaAccounts(env.DB, businessId);
      const { policies } = await loadPolicyAndTax(env.DB, businessId, branchId, false);

      const dupSerial = await env.DB
        .prepare(
          'SELECT id FROM rental_equipment WHERE business_id = ? AND LOWER(serial_no) = LOWER(?) LIMIT 1'
        )
        .bind(businessId, serialNo)
        .first<{ id: string }>()
        .catch(() => null);
      if (dupSerial && dupSerial.id !== existing?.id) {
        throw new GuardError(
          409,
          'DUPLICATE_SERIAL',
          `Serial number '${serialNo}' is already registered on another equipment unit.`
        );
      }

      const requestedEquipmentCode = cleanText(body.equipment_code, 48)?.toUpperCase();
      const codeToCheck = requestedEquipmentCode || existing?.equipment_code;
      if (codeToCheck) {
        const codeOwner = await env.DB.prepare(
          'SELECT id FROM rental_equipment WHERE business_id = ? AND equipment_code = ? LIMIT 1'
        ).bind(businessId, codeToCheck).first<{ id: string }>();
        if (codeOwner && codeOwner.id !== existing?.id) {
          throw new GuardError(409, 'DUPLICATE_EQUIPMENT_CODE', 'Equipment code is already registered in this business.');
        }
      }

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const defaultTaxRule = resolveEffectiveRentalPolicy(policies, {
        branch_id: branchId,
        rule_key: 'DEFAULT_RENTAL_TAX_TY_CD',
        as_of_date: today,
      });

      const id = existing?.id || nextId('req');
      const equipmentCode =
        cleanText(body.equipment_code, 48)?.toUpperCase() ||
        existing?.equipment_code ||
        genCode('EQ');
      const category = cleanText(body.category, 64) || existing?.category || 'Power Tools';
      const brandModel = cleanText(body.brand_model, 120) ?? existing?.brand_model ?? null;
      const hourlyRateMinor = Math.max(0, Math.trunc(Number(body.hourly_rate_minor ?? existing?.hourly_rate_minor ?? 0)));
      const dailyRateMinor = Math.max(0, Math.trunc(Number(body.daily_rate_minor ?? existing?.daily_rate_minor ?? 0)));
      const weeklyRateMinor = Math.max(0, Math.trunc(Number(body.weekly_rate_minor ?? existing?.weekly_rate_minor ?? 0)));
      const depositMinor = Math.max(0, Math.trunc(Number(body.deposit_minor ?? existing?.deposit_minor ?? 0)));
      const taxTyCd =
        cleanText(body.tax_ty_cd, 8)?.toUpperCase() ||
        existing?.tax_ty_cd ||
        defaultTaxRule?.text_value ||
        'B';
      const meterUnit = parseMeterUnit(body.meter_unit ?? existing?.meter_unit ?? 'HOURS');
      const currentMeter = Math.max(
        0,
        Number(body.current_meter_reading ?? existing?.current_meter_reading ?? 0)
      );
      const intervalMeter = Math.max(
        0,
        Number(body.maintenance_interval_meter ?? existing?.maintenance_interval_meter ?? 100)
      );
      const nextMaintMeter =
        body.next_maintenance_meter !== undefined && body.next_maintenance_meter !== null
          ? Math.max(0, Number(body.next_maintenance_meter))
          : existing?.next_maintenance_meter ?? currentMeter + intervalMeter;
      const intervalDays = Math.max(
        0,
        Math.trunc(Number(body.maintenance_interval_days ?? existing?.maintenance_interval_days ?? 90))
      );
      const nextMaintDate =
        cleanText(body.next_maintenance_date, 16) ??
        existing?.next_maintenance_date ??
        (intervalDays > 0 ? addDaysIsoDate(today, intervalDays) : null);
      const purchaseCostMinor = Math.max(
        0,
        Math.trunc(Number(body.purchase_cost_minor ?? existing?.purchase_cost_minor ?? 0))
      );
      const requestedFixedAssetId = cleanText(body.fixed_asset_id, 64);
      let fixedAssetId = requestedFixedAssetId ?? existing?.fixed_asset_id ?? null;
      const skuId = cleanText(body.sku_id, 64) ?? existing?.sku_id ?? null;
      const createsFixedAsset = body.create_fixed_asset === true && !fixedAssetId;
      if (
        (requestedFixedAssetId && requestedFixedAssetId !== existing?.fixed_asset_id) ||
        createsFixedAsset
      ) {
        requirePermission(ctx, 'ledger.post', branchId);
      }
      if (fixedAssetId) {
        const linkedAsset = await env.DB.prepare(
          'SELECT business_id, branch_id FROM fixed_assets WHERE id = ? LIMIT 1'
        ).bind(fixedAssetId).first<{ business_id: string; branch_id: string }>();
        if (!linkedAsset || linkedAsset.business_id !== businessId) {
          throw new GuardError(404, 'FIXED_ASSET_NOT_FOUND', 'Linked Fixed Asset was not found in this business.');
        }
        if (linkedAsset.branch_id !== branchId) {
          try {
            resolveBranchId(ctx, linkedAsset.branch_id);
          } catch {
            throw new GuardError(404, 'FIXED_ASSET_NOT_FOUND', 'Linked Fixed Asset was not found in this branch.');
          }
          throw new GuardError(409, 'FIXED_ASSET_BRANCH_CONFLICT', 'Rental equipment and its Fixed Asset must belong to the same branch.');
        }
        const otherEquipment = await env.DB.prepare(
          'SELECT id FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND fixed_asset_id = ? AND id != ? LIMIT 1'
        ).bind(businessId, branchId, fixedAssetId, existing?.id || '__new_equipment__').first<{ id: string }>();
        if (otherEquipment) {
          throw new GuardError(409, 'FIXED_ASSET_ALREADY_LINKED', 'Fixed Asset is already linked to another rental equipment unit.');
        }
      }
      if (skuId) {
        const sku = await env.DB.prepare(
          'SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1'
        ).bind(businessId, skuId).first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Selected consumable SKU was not found in this business.');
      }
      const rawStatus = String(body.status || existing?.status || 'AVAILABLE')
        .trim()
        .toUpperCase() as RentalEquipmentStatus;
      const status: RentalEquipmentStatus = VALID_EQUIP_STATUSES.has(rawStatus)
        ? rawStatus
        : 'AVAILABLE';
      const conditionGrade = parseConditionGrade(
        body.condition_grade ?? existing?.condition_grade ?? 'GOOD'
      );
      const notes = cleanText(body.notes, 240) ?? existing?.notes ?? null;

      const statements: D1Statement[] = [];
      let createdFixedAsset: RentalFixedAssetSummary | null = null;

      if (body.create_fixed_asset === true && !fixedAssetId && purchaseCostMinor > 0) {
        const faId = nextId('fa');
        const faCode = `FA-${equipmentCode}`;
        const lifeMonths = Math.max(1, Math.trunc(Number(body.useful_life_months ?? 48)));
        const salvageMinor = Math.max(0, Math.trunc(Number(body.salvage_value_minor ?? 0)));
        const depMethod = (
          ['STRAIGHT_LINE', 'REDUCING_BALANCE', 'UNITS_OF_PRODUCTION', 'NONE'].includes(
            String(body.depreciation_method || 'STRAIGHT_LINE').toUpperCase()
          )
            ? String(body.depreciation_method || 'STRAIGHT_LINE').toUpperCase()
            : 'STRAIGHT_LINE'
        ) as DepreciationMethod;
        const fundingAcct = cleanText(body.funding_account_code, 16) || '1030';
        const postAcqJournal = body.post_acquisition_journal !== false;

        const built = createFixedAssetStatements(env.DB, {
          businessId,
          branchId,
          assetId: faId,
          assetCode: faCode,
          serialNo,
          name: `${name}${brandModel ? ` (${brandModel})` : ''}`,
          assetCategory: `Rental · ${category}`,
          purchaseDate: cleanText(body.purchase_date, 16) || today,
          method: depMethod,
          usefulLifeMonths: lifeMonths,
          costMinor: purchaseCostMinor,
          salvageMinor,
          fundingAccountCode: fundingAcct,
          actorUid,
          idempotencyKey,
          nowIso,
          postJournal: postAcqJournal,
        });

        fixedAssetId = faId;
        createdFixedAsset = built.summary;
        if (built.journalInput) {
          try {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              built.journalInput,
              `rent_fa_acq:${idempotencyKey}`
            );
            statements.push(...posted.statements);
          } catch (err) {
            handleDomainError(err);
          }
        }
        statements.push(...built.statements);
      }

      const equipment: RentalEquipmentRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        equipment_code: equipmentCode,
        serial_no: serialNo,
        name,
        category,
        brand_model: brandModel,
        hourly_rate_minor: hourlyRateMinor,
        daily_rate_minor: dailyRateMinor,
        weekly_rate_minor: weeklyRateMinor,
        deposit_minor: depositMinor,
        tax_ty_cd: taxTyCd,
        meter_unit: meterUnit,
        current_meter_reading: currentMeter,
        maintenance_interval_meter: intervalMeter,
        next_maintenance_meter: nextMaintMeter,
        maintenance_interval_days: intervalDays,
        next_maintenance_date: nextMaintDate,
        purchase_cost_minor: purchaseCostMinor,
        fixed_asset_id: fixedAssetId,
        sku_id: skuId,
        status,
        condition_grade: conditionGrade,
        notes,
        idempotency_key: idempotencyKey,
        created_by: existing?.created_by || actorUid,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };

      const result = {
        ok: true,
        equipment,
        fixed_asset: createdFixedAsset,
      };

      statements.push(
        env.DB.prepare(
          `INSERT INTO rental_equipment (
            id, business_id, branch_id, equipment_code, serial_no, name, category, brand_model,
            hourly_rate_minor, daily_rate_minor, weekly_rate_minor, deposit_minor, tax_ty_cd,
            meter_unit, current_meter_reading, maintenance_interval_meter, next_maintenance_meter,
            maintenance_interval_days, next_maintenance_date, purchase_cost_minor, fixed_asset_id,
            sku_id, status, condition_grade, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            equipment_code = excluded.equipment_code,
            serial_no = excluded.serial_no,
            name = excluded.name,
            category = excluded.category,
            brand_model = excluded.brand_model,
            hourly_rate_minor = excluded.hourly_rate_minor,
            daily_rate_minor = excluded.daily_rate_minor,
            weekly_rate_minor = excluded.weekly_rate_minor,
            deposit_minor = excluded.deposit_minor,
            tax_ty_cd = excluded.tax_ty_cd,
            meter_unit = excluded.meter_unit,
            current_meter_reading = excluded.current_meter_reading,
            maintenance_interval_meter = excluded.maintenance_interval_meter,
            next_maintenance_meter = excluded.next_maintenance_meter,
            maintenance_interval_days = excluded.maintenance_interval_days,
            next_maintenance_date = excluded.next_maintenance_date,
            purchase_cost_minor = excluded.purchase_cost_minor,
            fixed_asset_id = excluded.fixed_asset_id,
            sku_id = excluded.sku_id,
            status = excluded.status,
            condition_grade = excluded.condition_grade,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          equipment.id,
          equipment.business_id,
          equipment.branch_id,
          equipment.equipment_code,
          equipment.serial_no,
          equipment.name,
          equipment.category,
          equipment.brand_model,
          equipment.hourly_rate_minor,
          equipment.daily_rate_minor,
          equipment.weekly_rate_minor,
          equipment.deposit_minor,
          equipment.tax_ty_cd,
          equipment.meter_unit,
          equipment.current_meter_reading,
          equipment.maintenance_interval_meter,
          equipment.next_maintenance_meter,
          equipment.maintenance_interval_days,
          equipment.next_maintenance_date,
          equipment.purchase_cost_minor,
          equipment.fixed_asset_id,
          equipment.sku_id,
          equipment.status,
          equipment.condition_grade,
          equipment.notes,
          idempotencyKey,
          equipment.created_by,
          equipment.created_at,
          equipment.updated_at
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_equipment',
          equipment.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, existing ? 200 : 201);
    });

    // 4. Link equipment to an existing Fixed Asset OR capitalize a new Fixed Asset from equipment
    router.post('/api/v2/equipment-rental/equipment/:id/link-fixed-asset', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const equipmentId = params.id;
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, equipmentId)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Rental equipment unit not found.');
      }
      const branchId = resolveBranchId(ctx, eq.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = scopeRentalIdempotencyKey(
        `equipment-link-fixed-asset:${eq.id}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const requestedFaId = cleanText(body.fixed_asset_id, 64) || eq.fixed_asset_id;
      if (eq.fixed_asset_id && requestedFaId && eq.fixed_asset_id !== requestedFaId) {
        throw new GuardError(409, 'FIXED_ASSET_ALREADY_LINKED', 'Equipment is already linked to a different Fixed Asset.');
      }

      const statements: D1Statement[] = [];
      let fixedAssetSummary: RentalFixedAssetSummary | null = null;
      let linkedFaId = requestedFaId || '';

      if (requestedFaId) {
        const existingFa = await env.DB
          .prepare('SELECT * FROM fixed_assets WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedFaId)
          .first<Record<string, unknown>>();
        if (!existingFa) {
          throw new GuardError(404, 'FIXED_ASSET_NOT_FOUND', 'Selected Fixed Asset record not found.');
        }
        if (String(existingFa.branch_id || 'main') !== branchId) {
          try {
            resolveBranchId(ctx, String(existingFa.branch_id || 'main'));
          } catch {
            throw new GuardError(404, 'FIXED_ASSET_NOT_FOUND', 'Selected Fixed Asset record not found in this branch.');
          }
          throw new GuardError(409, 'FIXED_ASSET_BRANCH_CONFLICT', 'Rental equipment and its Fixed Asset must belong to the same branch.');
        }
        const otherEquipment = await env.DB.prepare(
          'SELECT id FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND fixed_asset_id = ? AND id != ? LIMIT 1'
        ).bind(businessId, branchId, requestedFaId, eq.id).first<{ id: string }>();
        if (otherEquipment) {
          throw new GuardError(409, 'FIXED_ASSET_ALREADY_LINKED', 'Fixed Asset is already linked to another rental equipment unit.');
        }
        fixedAssetSummary = normalizeFixedAssetSummary(existingFa);
        statements.push(
          env.DB
            .prepare(
              `UPDATE fixed_assets
               SET serial_no = COALESCE(serial_no, ?), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(eq.serial_no, nowIso, businessId, branchId, requestedFaId)
        );
      } else {
        const costMinor = Math.max(
          0,
          Math.trunc(Number(body.cost_minor ?? eq.purchase_cost_minor ?? 0))
        );
        if (costMinor <= 0) {
          throw new GuardError(
            400,
            'INVALID_ASSET_COST',
            'Enter a positive asset acquisition cost to capitalize this tool onto Fixed Assets.'
          );
        }
        const faId = nextId('fa');
        linkedFaId = faId;
        const salvageMinor = Math.max(0, Math.trunc(Number(body.salvage_value_minor ?? 0)));
        const lifeMonths = Math.max(1, Math.trunc(Number(body.useful_life_months ?? 48)));
        const depMethod = (
          ['STRAIGHT_LINE', 'REDUCING_BALANCE', 'UNITS_OF_PRODUCTION', 'NONE'].includes(
            String(body.depreciation_method || 'STRAIGHT_LINE').toUpperCase()
          )
            ? String(body.depreciation_method || 'STRAIGHT_LINE').toUpperCase()
            : 'STRAIGHT_LINE'
        ) as DepreciationMethod;
        const fundingAcct = cleanText(body.funding_account_code, 16) || '1030';
        const postAcqJournal = body.post_acquisition_journal !== false;

        const built = createFixedAssetStatements(env.DB, {
          businessId,
          branchId: eq.branch_id,
          assetId: faId,
          assetCode: `FA-${eq.equipment_code}`,
          serialNo: eq.serial_no,
          name: `${eq.name}${eq.brand_model ? ` (${eq.brand_model})` : ''}`,
          assetCategory: `Rental · ${eq.category}`,
          purchaseDate: cleanText(body.purchase_date, 16) || today,
          method: depMethod,
          usefulLifeMonths: lifeMonths,
          costMinor,
          salvageMinor,
          fundingAccountCode: fundingAcct,
          actorUid,
          idempotencyKey,
          nowIso,
          postJournal: postAcqJournal,
        });
        fixedAssetSummary = built.summary;

        if (built.journalInput) {
          try {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              built.journalInput,
              `rent_fa_link:${idempotencyKey}`
            );
            statements.push(...posted.statements);
          } catch (err) {
            handleDomainError(err);
          }
        }
        statements.push(...built.statements);
      }

      statements.push(
        env.DB
          .prepare(
            `UPDATE rental_equipment
             SET fixed_asset_id = ?,
                 purchase_cost_minor = CASE WHEN purchase_cost_minor <= 0 THEN ? ELSE purchase_cost_minor END,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(
            linkedFaId,
            fixedAssetSummary?.cost_minor ?? eq.purchase_cost_minor,
            nowIso,
            businessId,
            branchId,
            eq.id
          )
      );

      const result = {
        ok: true,
        equipment_id: eq.id,
        fixed_asset_id: linkedFaId,
        fixed_asset: fixedAssetSummary,
      };
      statements.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_equipment_fa_link',
          eq.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, 200);
    });

    // 5. Create rental contract (RESERVED or ACTIVE_OUT checkout), enforce availability calendar, hold deposit into 2310
    router.post('/api/v2/equipment-rental/contracts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const equipmentId = cleanText(body.equipment_id, 64);
      const customerName = cleanText(body.customer_name, 140);
      if (!equipmentId || !customerName) {
        throw new GuardError(400, 'MISSING_FIELDS', 'equipment_id and customer_name are required.');
      }

      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, equipmentId)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Rental equipment unit not found.');
      }
      const branchId = resolveBranchId(ctx, eq.branch_id);
      if (body.branch_id && String(body.branch_id) !== branchId) {
        resolveBranchId(ctx, String(body.branch_id));
        throw new GuardError(409, 'EQUIPMENT_BRANCH_CONFLICT', 'Rental contract branch must match the equipment branch.');
      }
      requirePermission(ctx, 'sales.create', branchId);
      const hasExplicitDeposit = body.deposit_held_minor !== undefined || body.deposit_required_minor !== undefined;
      const requestedDeposit = Number(body.deposit_held_minor ?? body.deposit_required_minor ?? eq.deposit_minor ?? 0);
      if (requestedDeposit > 0 || !hasExplicitDeposit) requirePermission(ctx, 'ledger.post', branchId);
      if (Array.isArray(body.consumables) && body.consumables.length > 0) {
        requirePermission(ctx, 'inventory.adjust', branchId);
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-create:${equipmentId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      await ensureRentalCoaAccounts(env.DB, businessId);
      const [existingContractsRes, maintRes, { policies, taxRules }] = await Promise.all([
        env.DB
          .prepare(
            `SELECT * FROM rental_contracts
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND status IN ('RESERVED', 'ACTIVE_OUT')
             LIMIT 100`
          )
          .bind(businessId, branchId, equipmentId)
          .all<RentalContractRecord>()
          .catch(() => ({ results: [] as RentalContractRecord[] })),
        env.DB
          .prepare(
            `SELECT * FROM rental_maintenance_logs
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND status IN ('SCHEDULED', 'IN_PROGRESS')
             LIMIT 50`
          )
          .bind(businessId, branchId, equipmentId)
          .all<RentalMaintenanceLogRecord>()
          .catch(() => ({ results: [] as RentalMaintenanceLogRecord[] })),
        loadPolicyAndTax(env.DB, businessId, branchId, false),
      ]);

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const rateUnit = parseRateUnit(body.rate_unit, 'DAY');
      const rateQty = Math.max(1, Math.trunc(Number(body.rate_qty ?? 1)));
      const startAt = cleanText(body.start_at, 40) || nowIso;
      let dueReturnAt = cleanText(body.due_return_at, 40);
      if (!dueReturnAt) {
        try {
          dueReturnAt = computeDueReturnIso(startAt, rateUnit, rateQty);
        } catch (err) {
          handleDomainError(err);
        }
      }

      let conflicts = [];
      try {
        conflicts = findAvailabilityConflicts({
          equipment: eq,
          contracts: existingContractsRes.results || [],
          maintenance_logs: maintRes.results || [],
          start_at: startAt,
          end_at: dueReturnAt,
        });
      } catch (err) {
        handleDomainError(err);
      }
      if (conflicts.length > 0) {
        throw new GuardError(
          409,
          'AVAILABILITY_CONFLICT',
          `Equipment unavailable in this window: ${conflicts[0].label}`
        );
      }

      const defaultUnitRate = unitRateForEquipment(eq, rateUnit);
      const unitRateMinor = Math.max(
        0,
        Math.trunc(Number(body.unit_rate_minor ?? defaultUnitRate))
      );
      const taxTyCd =
        cleanText(body.tax_ty_cd, 8)?.toUpperCase() ||
        eq.tax_ty_cd ||
        resolveEffectiveRentalPolicy(policies, {
          branch_id: branchId,
          rule_key: 'DEFAULT_RENTAL_TAX_TY_CD',
          as_of_date: startAt.slice(0, 10),
        })?.text_value ||
        'B';
      const taxInclusive = body.tax_inclusive !== false;

      let rentalCharge;
      try {
        rentalCharge = computeRentalChargeMinor({
          unit_rate_minor: unitRateMinor,
          rate_qty: rateQty,
          tax_ty_cd: taxTyCd,
          tax_inclusive: taxInclusive,
          tax_rules: taxRules,
          as_of_date: startAt.slice(0, 10),
        });
      } catch (err) {
        handleDomainError(err);
      }

      const depPctRule = resolveEffectiveRentalPolicy(policies, {
        branch_id: branchId,
        rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
        as_of_date: startAt.slice(0, 10),
      });
      const defaultDepositReq =
        eq.deposit_minor > 0
          ? eq.deposit_minor
          : Math.round((rentalCharge.total_minor * (depPctRule?.value_int ?? 5000)) / 10_000);
      const depositRequiredMinor = Math.max(
        0,
        Math.trunc(Number(body.deposit_required_minor ?? defaultDepositReq))
      );
      const depositHeldMinor = Math.max(
        0,
        Math.trunc(Number(body.deposit_held_minor ?? depositRequiredMinor))
      );
      if (depositHeldMinor > 0) requirePermission(ctx, 'ledger.post', branchId);
      const depositMethod = parsePaymentMethod(body.deposit_method, 'mpesa');
      const requestedStatus = String(body.status || 'ACTIVE_OUT').trim().toUpperCase();
      const contractStatus = requestedStatus === 'RESERVED' ? 'RESERVED' : 'ACTIVE_OUT';

      const depositAcctRule = resolveEffectiveRentalPolicy(policies, {
        branch_id: branchId,
        rule_key: 'DEPOSIT_LIABILITY_ACCOUNT_CODE',
        as_of_date: today,
      });
      const depositAccountCode = depositAcctRule?.text_value || '2310';

      const contractId = nextId('rcnt');
      const contractNo = cleanText(body.contract_no, 40) || genCode('RNT');
      const checkoutMeter = Math.max(
        0,
        Number(body.checkout_meter_reading ?? eq.current_meter_reading ?? 0)
      );

      const statements: D1Statement[] = [];
      let checkoutJournalId: string | null = null;

      if (depositHeldMinor > 0) {
        const jId = makeJournalId('j_rnt_dep');
        try {
          const jInput = buildRentalDepositHoldJournalInput({
            journal_id: jId,
            business_id: businessId,
            branch_id: branchId,
            contract_id: contractId,
            contract_no: contractNo,
            equipment_name: eq.name,
            customer_name: customerName,
            entry_date: startAt.slice(0, 10) || today,
            payment_method: depositMethod,
            deposit_account_code: depositAccountCode,
            deposit_minor: depositHeldMinor,
            created_by: actorUid,
          });
          if (jInput) {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              jInput,
              `rnt_dep:${idempotencyKey}`
            );
            checkoutJournalId = posted.journal_id;
            statements.push(...posted.statements);
          }
        } catch (err) {
          handleDomainError(err);
        }
      }

      // Optional initial consumables sold alongside checkout
      const rawConsumables = Array.isArray(body.consumables)
        ? (body.consumables as Array<Record<string, unknown>>)
        : [];
      if (rawConsumables.length > 0) requirePermission(ctx, 'inventory.adjust', branchId);
      const createdConsumables: RentalContractConsumableRecord[] = [];
      let consumablesTotalMinor = 0;

      const consumablePlans = rawConsumables.map((line, index) => ({
        line,
        index,
        skuId: cleanText(line.sku_id, 64),
        qty: Math.max(0.01, Number(line.qty ?? 1)),
      }));
      const consumableSkuIds = [...new Set(
        consumablePlans.map((plan) => plan.skuId).filter((skuId): skuId is string => Boolean(skuId))
      )];
      const skuById = new Map<string, {
        id: string;
        name: string;
        unit: string;
        sell_price_minor: number;
        cost_price_minor: number;
        tax_ty_cd: string | null;
      }>();
      for (let offset = 0; offset < consumableSkuIds.length; offset += 80) {
        const skuChunk = consumableSkuIds.slice(offset, offset + 80);
        const skuRes = await env.DB
          .prepare(
            `SELECT id, name, unit, sell_price_minor, cost_price_minor, tax_ty_cd
             FROM vendor_skus
             WHERE business_id = ? AND deleted_at IS NULL
               AND id IN (${skuChunk.map(() => '?').join(', ')})`
          )
          .bind(businessId, ...skuChunk)
          .all<{
            id: string;
            name: string;
            unit: string;
            sell_price_minor: number;
            cost_price_minor: number;
            tax_ty_cd: string | null;
          }>()
          .catch(() => ({ results: [] as Array<{
            id: string;
            name: string;
            unit: string;
            sell_price_minor: number;
            cost_price_minor: number;
            tax_ty_cd: string | null;
          }> }));
        for (const row of skuRes.results || []) skuById.set(row.id, row);
      }
      for (const plan of consumablePlans) {
        if (plan.skuId && !skuById.has(plan.skuId)) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'Selected consumable SKU was not found in this business.');
        }
      }

      const stockBySku = new Map<string, number>();
      for (let offset = 0; offset < consumableSkuIds.length; offset += 80) {
        const skuChunk = consumableSkuIds.slice(offset, offset + 80);
        const stockRes = await env.DB
          .prepare(
            `SELECT sku_id, qty FROM vendor_stock_levels
             WHERE business_id = ? AND branch_id = ? AND warehouse_id = 'default'
               AND deleted_at IS NULL
               AND sku_id IN (${skuChunk.map(() => '?').join(', ')})`
          )
          .bind(businessId, branchId, ...skuChunk)
          .all<{ sku_id: string; qty: number }>()
          .catch(() => ({ results: [] as Array<{ sku_id: string; qty: number }> }));
        for (const row of stockRes.results || []) stockBySku.set(row.sku_id, Number(row.qty || 0));
      }

      const issueCandidates = consumablePlans.filter(
        (plan) =>
          plan.skuId &&
          stockBySku.has(plan.skuId) &&
          Number(stockBySku.get(plan.skuId) || 0) >= plan.qty
      );
      const issueResultsByPlanIndex = new Map<number, {
        sku_id: string;
        total_cost_minor: number;
        unit_cost_minor: number;
        qty_remaining: number;
      }>();
      if (issueCandidates.length > 0) {
        const issueBatch = await issueSkuStockForOperations(env.DB, {
          businessId,
          branchId,
          warehouseId: 'default',
          issueDate: today,
          actorUid,
          nowIso,
          operations: issueCandidates.map((plan) => ({
            skuId: plan.skuId!,
            qty: plan.qty,
            issueId: `${contractId}_c${plan.index}`,
          })),
        });
        statements.push(...issueBatch.persist_statements);
        issueCandidates.forEach((plan, index) => {
          issueResultsByPlanIndex.set(plan.index, issueBatch.results[index]);
        });
      }

      for (const plan of consumablePlans) {
        const { line, index, skuId, qty } = plan;
        let itemName = cleanText(line.item_name, 140) || 'Consumable';
        let unit = cleanText(line.unit, 24) || 'unit(s)';
        let unitPriceMinor = Math.max(0, Math.trunc(Number(line.unit_price_minor ?? 0)));
        let unitCostMinor = Math.max(0, Math.trunc(Number(line.unit_cost_minor ?? 0)));
        let lineTaxTy = cleanText(line.tax_ty_cd, 8)?.toUpperCase() || taxTyCd;

        if (skuId) {
          const skuRow = skuById.get(skuId);
          if (!skuRow) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'Selected consumable SKU was not found in this business.');
          }
          if (!line.item_name) itemName = skuRow.name;
          if (!line.unit) unit = skuRow.unit;
          if (line.unit_price_minor === undefined) unitPriceMinor = Number(skuRow.sell_price_minor || 0);
          if (line.unit_cost_minor === undefined) unitCostMinor = Number(skuRow.cost_price_minor || 0);
          if (!line.tax_ty_cd && skuRow.tax_ty_cd) lineTaxTy = skuRow.tax_ty_cd;

          const issued = issueResultsByPlanIndex.get(index);
          if (issued) unitCostMinor = issued.unit_cost_minor;
        }

        let calc;
        try {
          calc = computeConsumableLineMinor({
            qty,
            unit_price_minor: unitPriceMinor,
            unit_cost_minor: unitCostMinor,
            tax_ty_cd: lineTaxTy,
            tax_inclusive: line.tax_inclusive !== false,
            tax_rules: taxRules,
            as_of_date: today,
          });
        } catch (err) {
          handleDomainError(err);
        }

        const conId = nextId('rcon');
        const conRec: RentalContractConsumableRecord = {
          id: conId,
          business_id: businessId,
          branch_id: branchId,
          contract_id: contractId,
          sku_id: skuId,
          item_name: itemName,
          qty,
          unit,
          unit_price_minor: unitPriceMinor,
          unit_cost_minor: unitCostMinor,
          tax_ty_cd: lineTaxTy,
          net_minor: calc.net_minor,
          tax_minor: calc.tax_minor,
          total_minor: calc.total_minor,
          cogs_minor: calc.cogs_minor,
          settled: 0,
          journal_id: null,
          idempotency_key: `${idempotencyKey}:c${index}`,
          created_by: actorUid,
          created_at: nowIso,
        };
        createdConsumables.push(conRec);
        consumablesTotalMinor += calc.total_minor;

        statements.push(
          env.DB.prepare(
            `INSERT INTO rental_contract_consumables (
              id, business_id, branch_id, contract_id, sku_id, item_name, qty, unit,
              unit_price_minor, unit_cost_minor, tax_ty_cd, net_minor, tax_minor,
              total_minor, cogs_minor, settled, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
          ).bind(
            conRec.id,
            conRec.business_id,
            conRec.branch_id,
            conRec.contract_id,
            conRec.sku_id,
            conRec.item_name,
            conRec.qty,
            conRec.unit,
            conRec.unit_price_minor,
            conRec.unit_cost_minor,
            conRec.tax_ty_cd,
            conRec.net_minor,
            conRec.tax_minor,
            conRec.total_minor,
            conRec.cogs_minor,
            conRec.idempotency_key,
            conRec.created_by,
            conRec.created_at
          )
        );
      }

      const contract: RentalContractRecord = {
        id: contractId,
        business_id: businessId,
        branch_id: branchId,
        contract_no: contractNo,
        equipment_id: eq.id,
        customer_name: customerName,
        customer_phone: cleanText(body.customer_phone, 32),
        customer_id_no: cleanText(body.customer_id_no, 40),
        site_location: cleanText(body.site_location, 140),
        rate_unit: rateUnit,
        rate_qty: rateQty,
        unit_rate_minor: unitRateMinor,
        start_at: startAt,
        due_return_at: dueReturnAt,
        actual_return_at: null,
        checkout_meter_reading: checkoutMeter,
        return_meter_reading: null,
        rental_subtotal_minor: rentalCharge.subtotal_minor,
        tax_minor: rentalCharge.tax_minor,
        rental_total_minor: rentalCharge.total_minor,
        consumables_total_minor: consumablesTotalMinor,
        damage_fee_minor: 0,
        cleaning_fee_minor: 0,
        late_fee_minor: 0,
        deposit_required_minor: depositRequiredMinor,
        deposit_held_minor: depositHeldMinor,
        deposit_applied_minor: 0,
        deposit_refunded_minor: 0,
        deposit_method: depositMethod,
        settlement_method: null,
        payment_reference: cleanText(body.payment_reference, 64),
        tax_ty_cd: taxTyCd,
        status: contractStatus,
        checkout_journal_id: checkoutJournalId,
        settlement_journal_id: null,
        notes: cleanText(body.notes, 240),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      statements.push(
        env.DB.prepare(
          `INSERT INTO rental_contracts (
            id, business_id, branch_id, contract_no, equipment_id, customer_name, customer_phone,
            customer_id_no, site_location, rate_unit, rate_qty, unit_rate_minor, start_at, due_return_at,
            actual_return_at, checkout_meter_reading, return_meter_reading, rental_subtotal_minor,
            tax_minor, rental_total_minor, consumables_total_minor, damage_fee_minor, cleaning_fee_minor,
            late_fee_minor, deposit_required_minor, deposit_held_minor, deposit_applied_minor,
            deposit_refunded_minor, deposit_method, settlement_method, payment_reference, tax_ty_cd,
            status, checkout_journal_id, settlement_journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, 0, 0, 0, ?, ?, 0, 0, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          contract.id,
          contract.business_id,
          contract.branch_id,
          contract.contract_no,
          contract.equipment_id,
          contract.customer_name,
          contract.customer_phone,
          contract.customer_id_no,
          contract.site_location,
          contract.rate_unit,
          contract.rate_qty,
          contract.unit_rate_minor,
          contract.start_at,
          contract.due_return_at,
          contract.checkout_meter_reading,
          contract.rental_subtotal_minor,
          contract.tax_minor,
          contract.rental_total_minor,
          contract.consumables_total_minor,
          contract.deposit_required_minor,
          contract.deposit_held_minor,
          contract.deposit_method,
          contract.payment_reference,
          contract.tax_ty_cd,
          contract.status,
          contract.checkout_journal_id,
          contract.notes,
          contract.idempotency_key,
          contract.created_by,
          contract.created_at,
          contract.updated_at
        )
      );

      let checkoutInspection: RentalInspectionRecord | null = null;
      let checkoutMeterLog: RentalMeterLogRecord | null = null;
      let nextEqStatus: RentalEquipmentStatus = eq.status;

      if (contractStatus === 'ACTIVE_OUT') {
        nextEqStatus = 'RENTED_OUT';
        const inspId = nextId('rinsp');
        checkoutInspection = {
          id: inspId,
          business_id: businessId,
          branch_id: branchId,
          contract_id: contractId,
          equipment_id: eq.id,
          inspection_type: 'CHECKOUT',
          inspector_name: cleanText(body.inspector_name, 80) || actorUid,
          meter_reading: checkoutMeter,
          condition_grade: eq.condition_grade,
          checklist_json:
            body.checklist && typeof body.checklist === 'object'
              ? JSON.stringify(body.checklist)
              : JSON.stringify({
                  power_test_ok: true,
                  safety_guards_ok: true,
                  cables_hoses_ok: true,
                  accessories_complete: true,
                  clean_condition: true,
                }),
          damage_notes: cleanText(body.checkout_notes, 240),
          damage_charge_minor: 0,
          cleaning_fee_minor: 0,
          late_fee_minor: 0,
          requires_maintenance: 0,
          inspected_at: nowIso,
          idempotency_key: `chk_${idempotencyKey}`,
          created_by: actorUid,
          created_at: nowIso,
        };
        statements.push(
          env.DB.prepare(
            `INSERT INTO rental_inspections (
              id, business_id, branch_id, contract_id, equipment_id, inspection_type, inspector_name,
              meter_reading, condition_grade, checklist_json, damage_notes, damage_charge_minor,
              cleaning_fee_minor, late_fee_minor, requires_maintenance, inspected_at, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, 'CHECKOUT', ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?)`
          ).bind(
            checkoutInspection.id,
            businessId,
            branchId,
            contractId,
            eq.id,
            checkoutInspection.inspector_name,
            checkoutInspection.meter_reading,
            checkoutInspection.condition_grade,
            checkoutInspection.checklist_json,
            checkoutInspection.damage_notes,
            checkoutInspection.inspected_at,
            checkoutInspection.idempotency_key,
            actorUid,
            nowIso
          )
        );

        const mLogId = nextId('rmtr');
        checkoutMeterLog = {
          id: mLogId,
          business_id: businessId,
          branch_id: branchId,
          equipment_id: eq.id,
          contract_id: contractId,
          reading_value: checkoutMeter,
          delta_value: Math.max(0, Number((checkoutMeter - eq.current_meter_reading).toFixed(2))),
          source: 'CONTRACT_OUT',
          recorded_by: actorUid,
          recorded_at: nowIso,
          notes: `Checkout ${contractNo} (${customerName})`,
          idempotency_key: `mtr_out_${idempotencyKey}`,
        };
        statements.push(
          env.DB.prepare(
            `INSERT INTO rental_meter_logs (
              id, business_id, branch_id, equipment_id, contract_id, reading_value, delta_value,
              source, recorded_by, recorded_at, notes, idempotency_key
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CONTRACT_OUT', ?, ?, ?, ?)`
          ).bind(
            checkoutMeterLog.id,
            businessId,
            branchId,
            eq.id,
            contractId,
            checkoutMeterLog.reading_value,
            checkoutMeterLog.delta_value,
            actorUid,
            nowIso,
            checkoutMeterLog.notes,
            checkoutMeterLog.idempotency_key
          )
        );
      } else if (eq.status === 'AVAILABLE') {
        nextEqStatus = 'RESERVED';
      }

      statements.push(
        env.DB
          .prepare(
            `UPDATE rental_equipment
             SET status = ?, current_meter_reading = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(
            nextEqStatus,
            Math.max(eq.current_meter_reading, checkoutMeter),
            nowIso,
            businessId,
            branchId,
            eq.id
          )
      );

      const result = {
        ok: true,
        contract,
        consumables: createdConsumables,
        inspection: checkoutInspection,
        meter_log: checkoutMeterLog,
        equipment_status: nextEqStatus,
      };
      statements.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contracts',
          contract.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 6. Dispatch a RESERVED contract to ACTIVE_OUT
    router.post('/api/v2/equipment-rental/contracts/:id/dispatch', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractId = params.id;
      const contract = await env.DB
        .prepare('SELECT * FROM rental_contracts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, contractId)
        .first<RentalContractRecord>();
      if (!contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
      }
      const branchId = resolveBranchId(ctx, contract.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, contract.equipment_id)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-dispatch:${contractId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (contract.status !== 'RESERVED') {
        throw new GuardError(
          409,
          'INVALID_STATUS',
          `Only RESERVED contracts can be dispatched (current status: ${contract.status}).`
        );
      }

      if (eq.status === 'RENTED_OUT' || eq.status === 'MAINTENANCE' || eq.status === 'RETIRED') {
        throw new GuardError(
          409,
          'EQUIPMENT_BUSY',
          `Cannot dispatch: unit is currently ${eq.status}.`
        );
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const checkoutMeter = Math.max(
        eq.current_meter_reading,
        Number(body.checkout_meter_reading ?? eq.current_meter_reading)
      );
      const addDepositMinor = Math.max(0, Math.trunc(Number(body.additional_deposit_minor ?? 0)));
      const depositMethod = parsePaymentMethod(body.deposit_method, contract.deposit_method);

      const { policies } = await loadPolicyAndTax(env.DB, businessId, branchId, false);
      const depAcct =
        resolveEffectiveRentalPolicy(policies, {
          branch_id: contract.branch_id,
          rule_key: 'DEPOSIT_LIABILITY_ACCOUNT_CODE',
          as_of_date: todayIsoDate(),
        })?.text_value || '2310';

      const statements: D1Statement[] = [];
      let journalId = contract.checkout_journal_id || null;

      if (addDepositMinor > 0) {
        const jId = makeJournalId('j_rnt_dep_add');
        const jInput = buildRentalDepositHoldJournalInput({
          journal_id: jId,
          business_id: businessId,
          branch_id: contract.branch_id,
          contract_id: contract.id,
          contract_no: contract.contract_no,
          equipment_name: eq.name,
          customer_name: contract.customer_name,
          entry_date: todayIsoDate(),
          payment_method: depositMethod,
          deposit_account_code: depAcct,
          deposit_minor: addDepositMinor,
          created_by: actorUid,
        });
        if (jInput) {
          try {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              jInput,
              `rnt_disp_dep:${idempotencyKey}`
            );
            journalId = posted.journal_id;
            statements.push(...posted.statements);
          } catch (err) {
            handleDomainError(err);
          }
        }
      }

      const nextDepositHeld = contract.deposit_held_minor + addDepositMinor;
      const inspId = nextId('rinsp');
      const mtrId = nextId('rmtr');
      const deltaMeter = Math.max(0, Number((checkoutMeter - eq.current_meter_reading).toFixed(2)));

      statements.push(
        env.DB.prepare(
          `UPDATE rental_contracts
           SET status = 'ACTIVE_OUT',
               checkout_meter_reading = ?,
               deposit_held_minor = ?,
               checkout_journal_id = COALESCE(?, checkout_journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(checkoutMeter, nextDepositHeld, journalId, nowIso, businessId, branchId, contract.id),
        env.DB.prepare(
          `UPDATE rental_equipment
           SET status = 'RENTED_OUT',
               current_meter_reading = ?,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(checkoutMeter, nowIso, businessId, branchId, eq.id),
        env.DB.prepare(
          `INSERT INTO rental_inspections (
            id, business_id, branch_id, contract_id, equipment_id, inspection_type, inspector_name,
            meter_reading, condition_grade, checklist_json, damage_notes, damage_charge_minor,
            cleaning_fee_minor, late_fee_minor, requires_maintenance, inspected_at, idempotency_key,
            created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, 'CHECKOUT', ?, ?, ?, '{}', NULL, 0, 0, 0, 0, ?, ?, ?, ?)`
        ).bind(
          inspId,
          businessId,
          contract.branch_id,
          contract.id,
          eq.id,
          cleanText(body.inspector_name, 80) || actorUid,
          checkoutMeter,
          eq.condition_grade,
          nowIso,
          `disp_chk_${idempotencyKey}`,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO rental_meter_logs (
            id, business_id, branch_id, equipment_id, contract_id, reading_value, delta_value,
            source, recorded_by, recorded_at, notes, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CONTRACT_OUT', ?, ?, ?, ?)`
        ).bind(
          mtrId,
          businessId,
          contract.branch_id,
          eq.id,
          contract.id,
          checkoutMeter,
          deltaMeter,
          actorUid,
          nowIso,
          `Dispatched reservation ${contract.contract_no}`,
          `disp_mtr_${idempotencyKey}`
        )
      );

      const result = {
        ok: true,
        contract_id: contract.id,
        status: 'ACTIVE_OUT' as const,
        deposit_held_minor: nextDepositHeld,
        checkout_meter_reading: checkoutMeter,
      };
      statements.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contract_dispatch',
          contract.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, 200);
    });

    // 7. Extend contract due return date & recalculate hire total (validating calendar conflicts)
    router.post('/api/v2/equipment-rental/contracts/:id/extend', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractId = params.id;
      const contract = await env.DB
        .prepare('SELECT * FROM rental_contracts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, contractId)
        .first<RentalContractRecord>();
      if (!contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
      }
      const branchId = resolveBranchId(ctx, contract.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, contract.equipment_id)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-extend:${contractId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (contract.status !== 'RESERVED' && contract.status !== 'ACTIVE_OUT') {
        throw new GuardError(409, 'INVALID_STATUS', 'Cannot extend a closed or cancelled contract.');
      }

      const [otherContractsRes, maintRes, { taxRules }] = await Promise.all([
        env.DB
          .prepare(
            `SELECT * FROM rental_contracts
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND status IN ('RESERVED', 'ACTIVE_OUT')
             LIMIT 100`
          )
          .bind(businessId, branchId, contract.equipment_id)
          .all<RentalContractRecord>()
          .catch(() => ({ results: [] as RentalContractRecord[] })),
        env.DB
          .prepare(
            `SELECT * FROM rental_maintenance_logs
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND status IN ('SCHEDULED', 'IN_PROGRESS')
             LIMIT 50`
          )
          .bind(businessId, branchId, contract.equipment_id)
          .all<RentalMaintenanceLogRecord>()
          .catch(() => ({ results: [] as RentalMaintenanceLogRecord[] })),
        loadPolicyAndTax(env.DB, businessId, branchId, false),
      ]);
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found.');
      }

      const nextRateUnit = parseRateUnit(body.rate_unit, contract.rate_unit);
      const addQty = Math.max(0, Math.trunc(Number(body.add_qty ?? 0)));
      const nextRateQty = Math.max(
        1,
        Math.trunc(Number(body.rate_qty ?? (addQty > 0 ? contract.rate_qty + addQty : contract.rate_qty + 1)))
      );
      let nextDueAt = cleanText(body.due_return_at, 40);
      if (!nextDueAt) {
        try {
          nextDueAt = computeDueReturnIso(contract.start_at, nextRateUnit, nextRateQty);
        } catch (err) {
          handleDomainError(err);
        }
      }

      // Check calendar conflicts excluding current contract and ignoring current status since it holds this unit
      const pseudoEq: RentalEquipmentRecord = { ...eq, status: 'AVAILABLE' };
      let conflicts = [];
      try {
        conflicts = findAvailabilityConflicts({
          equipment: pseudoEq,
          contracts: otherContractsRes.results || [],
          maintenance_logs: maintRes.results || [],
          start_at: contract.start_at,
          end_at: nextDueAt,
          exclude_contract_id: contract.id,
        });
      } catch (err) {
        handleDomainError(err);
      }
      if (conflicts.length > 0) {
        throw new GuardError(
          409,
          'AVAILABILITY_CONFLICT',
          `Cannot extend due to conflict: ${conflicts[0].label}`
        );
      }

      const unitRateMinor = Math.max(
        0,
        Math.trunc(Number(body.unit_rate_minor ?? contract.unit_rate_minor))
      );
      let charge;
      try {
        charge = computeRentalChargeMinor({
          unit_rate_minor: unitRateMinor,
          rate_qty: nextRateQty,
          tax_ty_cd: contract.tax_ty_cd,
          tax_inclusive: body.tax_inclusive !== false,
          tax_rules: taxRules,
          as_of_date: contract.start_at.slice(0, 10),
        });
      } catch (err) {
        handleDomainError(err);
      }

      const nowIso = new Date().toISOString();
      const result = {
        ok: true,
        contract_id: contract.id,
        rate_unit: nextRateUnit,
        rate_qty: nextRateQty,
        due_return_at: nextDueAt,
        rental_subtotal_minor: charge.subtotal_minor,
        tax_minor: charge.tax_minor,
        rental_total_minor: charge.total_minor,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE rental_contracts
           SET rate_unit = ?, rate_qty = ?, unit_rate_minor = ?, due_return_at = ?,
               rental_subtotal_minor = ?, tax_minor = ?, rental_total_minor = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextRateUnit,
          nextRateQty,
          unitRateMinor,
          nextDueAt,
          charge.subtotal_minor,
          charge.tax_minor,
          charge.total_minor,
          nowIso,
          businessId,
          branchId,
          contract.id
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contract_extend',
          contract.id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 200);
    });

    // 8. Add consumables sold alongside a contract
    router.post('/api/v2/equipment-rental/contracts/:id/consumables', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractId = params.id;
      const contract = await env.DB
        .prepare('SELECT * FROM rental_contracts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, contractId)
        .first<RentalContractRecord>();
      if (!contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
      }
      const branchId = resolveBranchId(ctx, contract.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      requirePermission(ctx, 'inventory.adjust', branchId);
      requirePermission(ctx, 'ledger.post', branchId);
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, contract.equipment_id)
        .first<RentalEquipmentRecord>();
      if (!eq || eq.branch_id !== branchId) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-consumables:${contractId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (contract.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_STATUS', 'Cannot add consumables to a cancelled contract.');
      }

      await ensureRentalCoaAccounts(env.DB, businessId);
      const { taxRules } = await loadPolicyAndTax(env.DB, businessId, branchId, false);
      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);

      const skuId = cleanText(body.sku_id, 64);
      const qty = Math.max(0.01, Number(body.qty ?? 1));
      let itemName = cleanText(body.item_name, 140) || '';
      let unit = cleanText(body.unit, 24) || 'unit(s)';
      let unitPriceMinor = Math.max(0, Math.trunc(Number(body.unit_price_minor ?? 0)));
      let unitCostMinor = Math.max(0, Math.trunc(Number(body.unit_cost_minor ?? 0)));
      let taxTyCd = cleanText(body.tax_ty_cd, 8)?.toUpperCase() || contract.tax_ty_cd || 'B';

      const statements: D1Statement[] = [];

      if (skuId) {
        const skuRow = await env.DB
          .prepare(
            `SELECT id, name, unit, sell_price_minor, cost_price_minor, tax_ty_cd
             FROM vendor_skus
             WHERE business_id = ? AND id = ? AND deleted_at IS NULL
             LIMIT 1`
          )
          .bind(businessId, skuId)
          .first<{
            id: string;
            name: string;
            unit: string;
            sell_price_minor: number;
            cost_price_minor: number;
            tax_ty_cd: string | null;
          }>()
          .catch(() => null);
        if (!skuRow) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'Selected consumable SKU was not found in this business.');
        }
        if (skuRow) {
          if (!itemName) itemName = skuRow.name;
          if (!body.unit) unit = skuRow.unit;
          if (body.unit_price_minor === undefined) unitPriceMinor = Number(skuRow.sell_price_minor || 0);
          if (body.unit_cost_minor === undefined) unitCostMinor = Number(skuRow.cost_price_minor || 0);
          if (!body.tax_ty_cd && skuRow.tax_ty_cd) taxTyCd = skuRow.tax_ty_cd;
        }
        const stockRow = await env.DB
          .prepare(
            `SELECT qty FROM vendor_stock_levels
             WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = 'default' AND deleted_at IS NULL
             LIMIT 1`
          )
          .bind(businessId, skuId, contract.branch_id)
          .first<{ qty: number }>()
          .catch(() => null);
        if (stockRow && Number(stockRow.qty || 0) >= qty) {
          const issued = await issueSkuStockForOperation(env.DB, {
            businessId,
            branchId: contract.branch_id,
            warehouseId: 'default',
            skuId,
            qty,
            issueDate: today,
            issueId: `${contract.id}_${idempotencyKey.slice(0, 10)}`,
            actorUid,
            nowIso,
          });
          unitCostMinor = issued.unit_cost_minor;
          statements.push(...issued.persist_statements);
        }
      }

      if (!itemName) {
        throw new GuardError(400, 'MISSING_ITEM_NAME', 'item_name or valid sku_id is required.');
      }

      let calc;
      try {
        calc = computeConsumableLineMinor({
          qty,
          unit_price_minor: unitPriceMinor,
          unit_cost_minor: unitCostMinor,
          tax_ty_cd: taxTyCd,
          tax_inclusive: body.tax_inclusive !== false,
          tax_rules: taxRules,
          as_of_date: today,
        });
      } catch (err) {
        handleDomainError(err);
      }

      const conId = nextId('rcon');
      let immediateJournalId: string | null = null;
      const settledFlag = contract.status === 'RETURNED_SETTLED' ? 1 : 0;

      if (settledFlag === 1) {
        const payMethod = parsePaymentMethod(body.payment_method, contract.settlement_method || 'mpesa');
        const settledRes = buildRentalReturnSettlementJournalInput({
          journal_id: makeJournalId('j_rnt_con'),
          business_id: businessId,
          branch_id: contract.branch_id,
          contract_id: contract.id,
          contract_no: contract.contract_no,
          equipment_name: itemName,
          customer_name: contract.customer_name,
          entry_date: today,
          deposit_held_minor: 0,
          deposit_account_code: '2310',
          rental_net_minor: 0,
          rental_tax_minor: 0,
          damage_late_net_minor: 0,
          damage_late_tax_minor: 0,
          consumables_net_minor: calc.net_minor,
          consumables_tax_minor: calc.tax_minor,
          consumables_cogs_minor: calc.cogs_minor,
          settlement_method: payMethod,
          created_by: actorUid,
        });
        if (settledRes.journal) {
          requirePermission(ctx, 'ledger.post', branchId);
          settledRes.journal.source_type = 'RENTAL_CONSUMABLE_SALE';
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            settledRes.journal,
            `rnt_con_imm:${idempotencyKey}`
          );
          immediateJournalId = posted.journal_id;
          statements.push(...posted.statements);
        }
      }

      const consumable: RentalContractConsumableRecord = {
        id: conId,
        business_id: businessId,
        branch_id: contract.branch_id,
        contract_id: contract.id,
        sku_id: skuId,
        item_name: itemName,
        qty,
        unit,
        unit_price_minor: unitPriceMinor,
        unit_cost_minor: unitCostMinor,
        tax_ty_cd: taxTyCd,
        net_minor: calc.net_minor,
        tax_minor: calc.tax_minor,
        total_minor: calc.total_minor,
        cogs_minor: calc.cogs_minor,
        settled: settledFlag,
        journal_id: immediateJournalId,
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const result = {
        ok: true,
        consumable,
        consumables_total_minor: contract.consumables_total_minor + calc.total_minor,
      };

      statements.push(
        env.DB.prepare(
          `INSERT INTO rental_contract_consumables (
            id, business_id, branch_id, contract_id, sku_id, item_name, qty, unit,
            unit_price_minor, unit_cost_minor, tax_ty_cd, net_minor, tax_minor,
            total_minor, cogs_minor, settled, journal_id, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          consumable.id,
          consumable.business_id,
          consumable.branch_id,
          consumable.contract_id,
          consumable.sku_id,
          consumable.item_name,
          consumable.qty,
          consumable.unit,
          consumable.unit_price_minor,
          consumable.unit_cost_minor,
          consumable.tax_ty_cd,
          consumable.net_minor,
          consumable.tax_minor,
          consumable.total_minor,
          consumable.cogs_minor,
          settledFlag,
          consumable.journal_id,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE rental_contracts
           SET consumables_total_minor = consumables_total_minor + ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(calc.total_minor, nowIso, businessId, branchId, contract.id),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contract_consumables',
          conId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 9. Return inspection with damage/cleaning/late charges, deposit liability release & balanced GL settlement
    router.post('/api/v2/equipment-rental/contracts/:id/return', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractId = params.id;
      const contract = await env.DB
        .prepare('SELECT * FROM rental_contracts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, contractId)
        .first<RentalContractRecord>();
      if (!contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
      }
      const branchId = resolveBranchId(ctx, contract.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      requirePermission(ctx, 'ledger.post', branchId);
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, contract.equipment_id)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-return:${contractId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (contract.status !== 'ACTIVE_OUT' && contract.status !== 'RESERVED') {
        throw new GuardError(
          409,
          'ALREADY_CLOSED',
          `Contract '${contract.contract_no}' is already ${contract.status}.`
        );
      }

      await ensureRentalCoaAccounts(env.DB, businessId);
      const [consRes, otherActiveRes, { policies, taxRules }] = await Promise.all([
        env.DB
          .prepare(
            `SELECT * FROM rental_contract_consumables
             WHERE business_id = ? AND branch_id = ? AND contract_id = ? AND settled = 0
             LIMIT 100`
          )
          .bind(businessId, branchId, contract.id)
          .all<RentalContractConsumableRecord>()
          .catch(() => ({ results: [] as RentalContractConsumableRecord[] })),
        env.DB
          .prepare(
            `SELECT id, status FROM rental_contracts
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND id != ? AND status IN ('ACTIVE_OUT', 'RESERVED')
             LIMIT 20`
          )
          .bind(businessId, branchId, contract.equipment_id, contract.id)
          .all<{ id: string; status: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; status: string }> })),
        loadPolicyAndTax(env.DB, businessId, branchId, false),
      ]);

      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found.');
      }

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const actualReturnAt = cleanText(body.actual_return_at, 40) || nowIso;
      const returnMeter = Math.max(
        contract.checkout_meter_reading,
        Number(body.return_meter_reading ?? eq.current_meter_reading ?? contract.checkout_meter_reading)
      );
      const conditionGrade = parseConditionGrade(body.condition_grade, eq.condition_grade);
      const requiresMaintenance =
        body.requires_maintenance === true ||
        body.requires_maintenance === 1 ||
        conditionGrade === 'NEEDS_REPAIR';

      const latePolicy = resolveEffectiveRentalPolicy(policies, {
        branch_id: contract.branch_id,
        rule_key: 'LATE_FEE_PCT_PER_DAY_BPS',
        as_of_date: actualReturnAt.slice(0, 10),
      });
      const autoLate = computeLateReturnFeeMinor({
        due_return_at: contract.due_return_at,
        actual_return_at: actualReturnAt,
        daily_rate_minor: eq.daily_rate_minor,
        late_fee_pct_per_day_bps: latePolicy?.value_int ?? 10_000,
      });

      const damageFeeMinor = Math.max(0, Math.trunc(Number(body.damage_fee_minor ?? 0)));
      const cleaningFeeMinor = Math.max(0, Math.trunc(Number(body.cleaning_fee_minor ?? 0)));
      const lateFeeMinor = Math.max(
        0,
        Math.trunc(
          Number(
            body.late_fee_minor !== undefined && body.late_fee_minor !== null
              ? body.late_fee_minor
              : autoLate.suggested_late_fee_minor
          )
        )
      );
      const totalExtraFeesGross = damageFeeMinor + cleaningFeeMinor + lateFeeMinor;

      const damageTaxCode =
        resolveEffectiveRentalPolicy(policies, {
          branch_id: contract.branch_id,
          rule_key: 'DEFAULT_DAMAGE_TAX_TY_CD',
          as_of_date: actualReturnAt.slice(0, 10),
        })?.text_value || contract.tax_ty_cd || 'B';
      const damageTaxRule = resolveEffectiveTaxRule([...taxRules], damageTaxCode, actualReturnAt.slice(0, 10));
      const feeSplit =
        totalExtraFeesGross > 0
          ? computeLineTaxMinor({
              qty: 1,
              unitPriceMinor: totalExtraFeesGross,
              rateBps: damageTaxRule?.rate_bps ?? 0,
              taxInclusive: body.fee_tax_inclusive !== false,
            })
          : { taxableMinor: 0, taxMinor: 0, totalMinor: 0 };

      const unsettledConsumables = consRes.results || [];
      let consNetMinor = 0;
      let consTaxMinor = 0;
      let consCogsMinor = 0;
      for (const c of unsettledConsumables) {
        consNetMinor += Math.max(0, Math.trunc(c.net_minor || 0));
        consTaxMinor += Math.max(0, Math.trunc(c.tax_minor || 0));
        consCogsMinor += Math.max(0, Math.trunc(c.cogs_minor || 0));
      }

      const depositAccountCode =
        resolveEffectiveRentalPolicy(policies, {
          branch_id: contract.branch_id,
          rule_key: 'DEPOSIT_LIABILITY_ACCOUNT_CODE',
          as_of_date: actualReturnAt.slice(0, 10),
        })?.text_value || '2310';
      const settlementMethod = parsePaymentMethod(body.settlement_method, contract.deposit_method || 'mpesa');

      const settlement = buildRentalReturnSettlementJournalInput({
        journal_id: makeJournalId('j_rnt_ret'),
        business_id: businessId,
        branch_id: contract.branch_id,
        contract_id: contract.id,
        contract_no: contract.contract_no,
        equipment_name: eq.name,
        customer_name: contract.customer_name,
        entry_date: actualReturnAt.slice(0, 10) || today,
        deposit_held_minor: contract.deposit_held_minor,
        deposit_account_code: depositAccountCode,
        rental_net_minor: contract.rental_subtotal_minor,
        rental_tax_minor: contract.tax_minor,
        damage_late_net_minor: feeSplit.taxableMinor,
        damage_late_tax_minor: feeSplit.taxMinor,
        consumables_net_minor: consNetMinor,
        consumables_tax_minor: consTaxMinor,
        consumables_cogs_minor: consCogsMinor,
        settlement_method: settlementMethod,
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      let settlementJournalId: string | null = null;

      if (settlement.journal) {
        try {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            settlement.journal,
            `rnt_ret:${idempotencyKey}`
          );
          settlementJournalId = posted.journal_id;
          statements.push(...posted.statements);
        } catch (err) {
          handleDomainError(err);
        }
      }

      const inspId = nextId('rinsp');
      const checklistJson =
        body.checklist && typeof body.checklist === 'object'
          ? JSON.stringify(body.checklist)
          : cleanText(body.checklist_json, 1000) || '{}';
      const inspection: RentalInspectionRecord = {
        id: inspId,
        business_id: businessId,
        branch_id: contract.branch_id,
        contract_id: contract.id,
        equipment_id: eq.id,
        inspection_type: 'RETURN',
        inspector_name: cleanText(body.inspector_name, 80) || actorUid,
        meter_reading: returnMeter,
        condition_grade: conditionGrade,
        checklist_json: checklistJson,
        damage_notes: cleanText(body.damage_notes, 240),
        damage_charge_minor: damageFeeMinor,
        cleaning_fee_minor: cleaningFeeMinor,
        late_fee_minor: lateFeeMinor,
        requires_maintenance: requiresMaintenance ? 1 : 0,
        inspected_at: actualReturnAt,
        idempotency_key: `ret_chk_${idempotencyKey}`,
        created_by: actorUid,
        created_at: nowIso,
      };

      const mtrId = nextId('rmtr');
      const deltaMeter = Math.max(0, Number((returnMeter - contract.checkout_meter_reading).toFixed(2)));
      const meterLog: RentalMeterLogRecord = {
        id: mtrId,
        business_id: businessId,
        branch_id: contract.branch_id,
        equipment_id: eq.id,
        contract_id: contract.id,
        reading_value: returnMeter,
        delta_value: deltaMeter,
        source: 'CONTRACT_RETURN',
        recorded_by: actorUid,
        recorded_at: actualReturnAt,
        notes: `Return inspection ${contract.contract_no} (${deltaMeter} ${eq.meter_unit} used)`,
        idempotency_key: `ret_mtr_${idempotencyKey}`,
      };

      const hasOtherActive = (otherActiveRes.results || []).some((r) => r.status === 'ACTIVE_OUT');
      const hasOtherReserved = (otherActiveRes.results || []).some((r) => r.status === 'RESERVED');
      const nextEqStatus: RentalEquipmentStatus = requiresMaintenance
        ? 'MAINTENANCE'
        : hasOtherActive
          ? 'RENTED_OUT'
          : hasOtherReserved
            ? 'RESERVED'
            : 'AVAILABLE';

      let autoMaintOrder: RentalMaintenanceLogRecord | null = null;
      if (requiresMaintenance) {
        const maintId = nextId('rmnt');
        autoMaintOrder = {
          id: maintId,
          business_id: businessId,
          branch_id: contract.branch_id,
          equipment_id: eq.id,
          contract_id: contract.id,
          maintenance_type: 'REPAIR',
          description:
            cleanText(body.damage_notes, 200) ||
            `Post-return inspection repair flagged on ${contract.contract_no}`,
          vendor_name: null,
          parts_cost_minor: 0,
          labor_cost_minor: 0,
          tax_minor: 0,
          total_cost_minor: 0,
          tax_ty_cd: damageTaxCode,
          payment_method: 'cash',
          meter_at_service: returnMeter,
          scheduled_date: today,
          completed_date: null,
          next_due_meter: null,
          next_due_date: null,
          status: 'SCHEDULED',
          journal_id: null,
          idempotency_key: `ret_mnt_${idempotencyKey}`,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };
        statements.push(
          env.DB.prepare(
            `INSERT INTO rental_maintenance_logs (
              id, business_id, branch_id, equipment_id, contract_id, maintenance_type, description,
              vendor_name, parts_cost_minor, labor_cost_minor, tax_minor, total_cost_minor, tax_ty_cd,
              payment_method, meter_at_service, scheduled_date, completed_date, next_due_meter, next_due_date,
              status, journal_id, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'REPAIR', ?, NULL, 0, 0, 0, 0, ?, 'cash', ?, ?, NULL, NULL, NULL, 'SCHEDULED', NULL, ?, ?, ?, ?)`
          ).bind(
            autoMaintOrder.id,
            businessId,
            contract.branch_id,
            eq.id,
            contract.id,
            autoMaintOrder.description,
            autoMaintOrder.tax_ty_cd,
            autoMaintOrder.meter_at_service,
            autoMaintOrder.scheduled_date,
            autoMaintOrder.idempotency_key,
            actorUid,
            nowIso,
            nowIso
          )
        );
      }

      statements.push(
        env.DB.prepare(
          `UPDATE rental_contracts
           SET status = 'RETURNED_SETTLED',
               actual_return_at = ?,
               return_meter_reading = ?,
               damage_fee_minor = ?,
               cleaning_fee_minor = ?,
               late_fee_minor = ?,
               deposit_applied_minor = ?,
               deposit_refunded_minor = ?,
               settlement_method = ?,
               payment_reference = COALESCE(?, payment_reference),
               settlement_journal_id = ?,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          actualReturnAt,
          returnMeter,
          damageFeeMinor,
          cleaningFeeMinor,
          lateFeeMinor,
          settlement.deposit_applied_minor,
          settlement.deposit_refunded_minor,
          settlementMethod,
          cleanText(body.payment_reference, 64),
          settlementJournalId,
          nowIso,
          businessId,
          branchId,
          contract.id
        ),
        env.DB.prepare(
          `UPDATE rental_contract_consumables
           SET settled = 1, journal_id = COALESCE(journal_id, ?)
           WHERE business_id = ? AND branch_id = ? AND contract_id = ? AND settled = 0`
        ).bind(settlementJournalId, businessId, branchId, contract.id),
        env.DB.prepare(
          `INSERT INTO rental_inspections (
            id, business_id, branch_id, contract_id, equipment_id, inspection_type, inspector_name,
            meter_reading, condition_grade, checklist_json, damage_notes, damage_charge_minor,
            cleaning_fee_minor, late_fee_minor, requires_maintenance, inspected_at, idempotency_key,
            created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          inspection.id,
          businessId,
          contract.branch_id,
          contract.id,
          eq.id,
          inspection.inspector_name,
          inspection.meter_reading,
          inspection.condition_grade,
          inspection.checklist_json,
          inspection.damage_notes,
          inspection.damage_charge_minor,
          inspection.cleaning_fee_minor,
          inspection.late_fee_minor,
          inspection.requires_maintenance,
          inspection.inspected_at,
          inspection.idempotency_key,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO rental_meter_logs (
            id, business_id, branch_id, equipment_id, contract_id, reading_value, delta_value,
            source, recorded_by, recorded_at, notes, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CONTRACT_RETURN', ?, ?, ?, ?)`
        ).bind(
          meterLog.id,
          businessId,
          contract.branch_id,
          eq.id,
          contract.id,
          meterLog.reading_value,
          meterLog.delta_value,
          actorUid,
          meterLog.recorded_at,
          meterLog.notes,
          meterLog.idempotency_key
        ),
        env.DB.prepare(
          `UPDATE rental_equipment
           SET status = ?,
               condition_grade = ?,
               current_meter_reading = ?,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextEqStatus,
          conditionGrade,
          Math.max(eq.current_meter_reading, returnMeter),
          nowIso,
          businessId,
          branchId,
          eq.id
        )
      );

      const result = {
        ok: true,
        contract_id: contract.id,
        status: 'RETURNED_SETTLED' as const,
        equipment_status: nextEqStatus,
        inspection,
        meter_log: meterLog,
        auto_maintenance: autoMaintOrder,
        settlement: {
          total_charges_minor: settlement.total_charges_minor,
          deposit_applied_minor: settlement.deposit_applied_minor,
          deposit_refunded_minor: settlement.deposit_refunded_minor,
          balance_due_minor: settlement.balance_due_minor,
          journal_id: settlementJournalId,
        },
      };

      statements.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contract_return',
          contract.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: contract.branch_id,
        eventType: 'RENTAL_RETURN_SETTLED',
        entityType: 'rental_contracts',
        entityId: contract.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          contract_no: contract.contract_no,
          serial_no: eq.serial_no,
          deposit_refunded_minor: settlement.deposit_refunded_minor,
          balance_due_minor: settlement.balance_due_minor,
        },
      }).catch(() => undefined);

      return jsonResponse(result, 200);
    });

    // 10. Cancel RESERVED contract & refund deposit liability (2310)
    router.post('/api/v2/equipment-rental/contracts/:id/cancel', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractId = params.id;
      const contract = await env.DB
        .prepare('SELECT * FROM rental_contracts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, contractId)
        .first<RentalContractRecord>();
      if (!contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
      }
      const branchId = resolveBranchId(ctx, contract.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      if (contract.deposit_held_minor > 0) requirePermission(ctx, 'ledger.post', branchId);
      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, contract.equipment_id)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `contract-cancel:${contractId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (contract.status !== 'RESERVED') {
        throw new GuardError(
          409,
          'CANNOT_CANCEL',
          'Only RESERVED contracts can be cancelled with a full deposit refund.'
        );
      }

      await ensureRentalCoaAccounts(env.DB, businessId);
      const [otherActiveRes, { policies }] = await Promise.all([
        env.DB
          .prepare(
            `SELECT id, status FROM rental_contracts
             WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND id != ? AND status IN ('ACTIVE_OUT', 'RESERVED')
             LIMIT 20`
          )
          .bind(businessId, branchId, contract.equipment_id, contract.id)
          .all<{ id: string; status: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; status: string }> })),
        loadPolicyAndTax(env.DB, businessId, branchId, false),
      ]);

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const refundMethod = parsePaymentMethod(body.refund_method, contract.deposit_method || 'mpesa');
      const depAcct =
        resolveEffectiveRentalPolicy(policies, {
          branch_id: contract.branch_id,
          rule_key: 'DEPOSIT_LIABILITY_ACCOUNT_CODE',
          as_of_date: today,
        })?.text_value || '2310';

      const statements: D1Statement[] = [];
      let refundJournalId: string | null = null;

      if (contract.deposit_held_minor > 0) {
        const jId = makeJournalId('j_rnt_ref');
        const jInput = buildRentalDepositRefundJournalInput({
          journal_id: jId,
          business_id: businessId,
          branch_id: contract.branch_id,
          contract_id: contract.id,
          contract_no: contract.contract_no,
          customer_name: contract.customer_name,
          entry_date: today,
          refund_method: refundMethod,
          deposit_account_code: depAcct,
          refund_minor: contract.deposit_held_minor,
          created_by: actorUid,
        });
        if (jInput) {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `rnt_cxl:${idempotencyKey}`
          );
          refundJournalId = posted.journal_id;
          statements.push(...posted.statements);
        }
      }

      const nextEqStatus: RentalEquipmentStatus | null = (otherActiveRes.results || []).some(
        (r) => r.status === 'ACTIVE_OUT'
      )
        ? 'RENTED_OUT'
        : (otherActiveRes.results || []).some((r) => r.status === 'RESERVED')
          ? 'RESERVED'
          : 'AVAILABLE';

      statements.push(
        env.DB.prepare(
          `UPDATE rental_contracts
           SET status = 'CANCELLED',
               deposit_refunded_minor = deposit_held_minor,
               settlement_method = ?,
               settlement_journal_id = COALESCE(?, settlement_journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(refundMethod, refundJournalId, nowIso, businessId, branchId, contract.id),
        env.DB.prepare(
          `UPDATE rental_equipment
           SET status = CASE WHEN status = 'RESERVED' THEN ? ELSE status END,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nextEqStatus, nowIso, businessId, branchId, eq.id)
      );

      const result = {
        ok: true,
        contract_id: contract.id,
        status: 'CANCELLED' as const,
        deposit_refunded_minor: contract.deposit_held_minor,
        journal_id: refundJournalId,
      };
      statements.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_contract_cancel',
          contract.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, 200);
    });

    // 11. Manual Meter Reading Log
    router.post('/api/v2/equipment-rental/meter-logs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const equipmentId = cleanText(body.equipment_id, 64);
      if (!equipmentId) {
        throw new GuardError(400, 'MISSING_EQUIPMENT', 'equipment_id is required.');
      }

      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, equipmentId)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found.');
      }
      const branchId = resolveBranchId(ctx, eq.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const contractId = cleanText(body.contract_id, 64);
      if (contractId) {
        const contract = await env.DB.prepare(
          'SELECT id FROM rental_contracts WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, equipmentId, contractId).first<{ id: string }>();
        if (!contract) throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Linked rental contract not found in this branch.');
      }
      const idempotencyKey = scopeRentalIdempotencyKey(
        `meter-log:${equipmentId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const readingVal = Math.max(0, Number(body.reading_value ?? eq.current_meter_reading));
      const deltaVal = Math.max(0, Number((readingVal - eq.current_meter_reading).toFixed(2)));
      const nowIso = new Date().toISOString();
      const recordedAt = cleanText(body.recorded_at, 40) || nowIso;
      const actorUid = effectiveActorUid(ctx);
      const id = nextId('rmtr');

      const meterLog: RentalMeterLogRecord = {
        id,
        business_id: businessId,
        branch_id: eq.branch_id,
        equipment_id: eq.id,
        contract_id: contractId,
        reading_value: readingVal,
        delta_value: deltaVal,
        source: 'MANUAL',
        recorded_by: actorUid,
        recorded_at: recordedAt,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
      };

      const result = { ok: true, meter_log: meterLog };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO rental_meter_logs (
            id, business_id, branch_id, equipment_id, contract_id, reading_value, delta_value,
            source, recorded_by, recorded_at, notes, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?)`
        ).bind(
          meterLog.id,
          businessId,
          eq.branch_id,
          eq.id,
          meterLog.contract_id,
          meterLog.reading_value,
          meterLog.delta_value,
          actorUid,
          meterLog.recorded_at,
          meterLog.notes,
          idempotencyKey
        ),
        env.DB.prepare(
          `UPDATE rental_equipment
           SET current_meter_reading = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(Math.max(eq.current_meter_reading, readingVal), nowIso, businessId, branchId, eq.id),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_meter_logs',
          meterLog.id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 12. Maintenance Schedules & Completed Maintenance Work Orders (posts 5235 expense GL)
    router.post('/api/v2/equipment-rental/maintenance', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const existingId = cleanText(body.id, 64);
      const existingMaint = existingId
        ? await env.DB
            .prepare('SELECT * FROM rental_maintenance_logs WHERE id = ? LIMIT 1')
            .bind(existingId)
            .first<RentalMaintenanceLogRecord>()
        : null;
      if (existingMaint && existingMaint.business_id !== businessId) {
        throw new GuardError(404, 'MAINTENANCE_NOT_FOUND', 'Maintenance record not found.');
      }

      const equipmentId = cleanText(body.equipment_id, 64) || existingMaint?.equipment_id || '';
      if (!equipmentId) {
        throw new GuardError(400, 'MISSING_EQUIPMENT', 'equipment_id is required.');
      }

      const eq = await env.DB
        .prepare('SELECT * FROM rental_equipment WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, equipmentId)
        .first<RentalEquipmentRecord>();
      if (!eq) {
        throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment unit not found.');
      }
      const branchId = resolveBranchId(ctx, eq.branch_id);
      if (existingMaint && existingMaint.branch_id !== branchId) {
        try {
          resolveBranchId(ctx, existingMaint.branch_id);
        } catch {
          throw new GuardError(404, 'MAINTENANCE_NOT_FOUND', 'Maintenance record not found in this branch.');
        }
        throw new GuardError(409, 'MAINTENANCE_BRANCH_CONFLICT', 'Maintenance records cannot be reassigned between branches.');
      }
      if (existingMaint && existingMaint.equipment_id !== eq.id) {
        throw new GuardError(409, 'MAINTENANCE_EQUIPMENT_CONFLICT', 'Maintenance record must remain linked to its original equipment unit.');
      }
      requirePermission(ctx, 'inventory.adjust', branchId);

      const contractId = cleanText(body.contract_id, 64) ?? existingMaint?.contract_id ?? null;
      const requestedMaintenanceStatus = String(body.status || existingMaint?.status || 'SCHEDULED').trim().toUpperCase();
      const requestedMaintenanceCost = Math.max(0, Math.trunc(Number(body.parts_cost_minor ?? existingMaint?.parts_cost_minor ?? 0))) +
        Math.max(0, Math.trunc(Number(body.labor_cost_minor ?? existingMaint?.labor_cost_minor ?? 0)));
      if (requestedMaintenanceStatus === 'COMPLETED' && requestedMaintenanceCost > 0) {
        requirePermission(ctx, 'ledger.post', branchId);
      }
      if (contractId) {
        const contract = await env.DB.prepare(
          'SELECT id FROM rental_contracts WHERE business_id = ? AND branch_id = ? AND equipment_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, equipmentId, contractId).first<{ id: string }>();
        if (!contract) throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Linked rental contract not found in this branch.');
      }

      const idempotencyKey = scopeRentalIdempotencyKey(
        `maintenance:${existingId || equipmentId}`,
        branchId,
        requireIdempotencyKey(request, body)
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      await ensureRentalCoaAccounts(env.DB, businessId);
      const { taxRules } = await loadPolicyAndTax(env.DB, businessId, branchId, false);

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);

      const rawType = String(body.maintenance_type || existingMaint?.maintenance_type || 'PREVENTIVE')
        .trim()
        .toUpperCase() as RentalMaintenanceType;
      const maintenanceType: RentalMaintenanceType = VALID_MAINT_TYPES.has(rawType)
        ? rawType
        : 'PREVENTIVE';
      const rawStatus = String(body.status || existingMaint?.status || 'SCHEDULED')
        .trim()
        .toUpperCase() as RentalMaintenanceStatus;
      const nextStatus: RentalMaintenanceStatus = VALID_MAINT_STATUSES.has(rawStatus)
        ? rawStatus
        : 'SCHEDULED';

      const description =
        cleanText(body.description, 240) ||
        existingMaint?.description ||
        `${maintenanceType} service`;
      const vendorName = cleanText(body.vendor_name, 120) ?? existingMaint?.vendor_name ?? null;
      const partsCostMinor = Math.max(
        0,
        Math.trunc(Number(body.parts_cost_minor ?? existingMaint?.parts_cost_minor ?? 0))
      );
      const laborCostMinor = Math.max(
        0,
        Math.trunc(Number(body.labor_cost_minor ?? existingMaint?.labor_cost_minor ?? 0))
      );
      const taxTyCd =
        cleanText(body.tax_ty_cd, 8)?.toUpperCase() || existingMaint?.tax_ty_cd || 'B';
      const paymentMethod = parsePaymentMethod(
        body.payment_method ?? existingMaint?.payment_method,
        'cash'
      );
      const meterAtService = Math.max(
        eq.current_meter_reading,
        Number(body.meter_at_service ?? existingMaint?.meter_at_service ?? eq.current_meter_reading)
      );
      const scheduledDate =
        cleanText(body.scheduled_date, 16) || existingMaint?.scheduled_date || today;
      const completedDate =
        nextStatus === 'COMPLETED'
          ? cleanText(body.completed_date, 16) || existingMaint?.completed_date || today
          : existingMaint?.completed_date ?? null;

      const defaultNextMeter =
        eq.maintenance_interval_meter > 0
          ? Number((meterAtService + eq.maintenance_interval_meter).toFixed(2))
          : null;
      const defaultNextDate =
        eq.maintenance_interval_days > 0
          ? addDaysIsoDate(completedDate || scheduledDate, eq.maintenance_interval_days)
          : null;
      const nextDueMeter =
        body.next_due_meter !== undefined && body.next_due_meter !== null
          ? Number(body.next_due_meter)
          : nextStatus === 'COMPLETED'
            ? defaultNextMeter
            : existingMaint?.next_due_meter ?? null;
      const nextDueDate =
        cleanText(body.next_due_date, 16) ??
        (nextStatus === 'COMPLETED' ? defaultNextDate : existingMaint?.next_due_date ?? null);

      const maintId = existingMaint?.id || nextId('rmnt');
      const statements: D1Statement[] = [];
      let journalId = existingMaint?.journal_id ?? null;
      let taxMinor = existingMaint?.tax_minor ?? 0;
      let totalCostMinor = partsCostMinor + laborCostMinor;

      const transitioningToCompleted =
        nextStatus === 'COMPLETED' && existingMaint?.status !== 'COMPLETED';

      if (transitioningToCompleted && totalCostMinor > 0) requirePermission(ctx, 'ledger.post', branchId);

      if (transitioningToCompleted && totalCostMinor > 0 && !journalId) {
        try {
          const built = buildRentalMaintenanceJournalInput({
            journal_id: makeJournalId('j_rnt_mnt'),
            business_id: businessId,
            branch_id: eq.branch_id,
            maintenance_id: maintId,
            equipment_id: eq.id,
            equipment_name: eq.name,
            description,
            entry_date: completedDate || today,
            parts_cost_minor: partsCostMinor,
            labor_cost_minor: laborCostMinor,
            tax_ty_cd: taxTyCd,
            tax_rules: taxRules,
            payment_method: paymentMethod,
            created_by: actorUid,
          });
          taxMinor = built.tax_minor;
          totalCostMinor = built.total_minor;
          if (built.journal) {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              built.journal,
              `rnt_mnt:${idempotencyKey}`
            );
            journalId = posted.journal_id;
            statements.push(...posted.statements);
          }
        } catch (err) {
          handleDomainError(err);
        }
      }

      if (transitioningToCompleted) {
        const deltaMeter = Math.max(0, Number((meterAtService - eq.current_meter_reading).toFixed(2)));
        statements.push(
          env.DB.prepare(
            `INSERT INTO rental_meter_logs (
              id, business_id, branch_id, equipment_id, contract_id, reading_value, delta_value,
              source, recorded_by, recorded_at, notes, idempotency_key
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'MAINTENANCE', ?, ?, ?, ?)`
          ).bind(
            nextId('rmtr'),
            businessId,
            eq.branch_id,
            eq.id,
            existingMaint?.contract_id ?? null,
            meterAtService,
            deltaMeter,
            actorUid,
            nowIso,
            `Service completed: ${description}`,
            `mnt_mtr_${idempotencyKey}`
          )
        );
      }

      let nextEqStatus: RentalEquipmentStatus = eq.status;
      if (nextStatus === 'IN_PROGRESS' && eq.status !== 'RENTED_OUT') {
        nextEqStatus = 'MAINTENANCE';
      } else if (nextStatus === 'COMPLETED' && eq.status === 'MAINTENANCE') {
        nextEqStatus = 'AVAILABLE';
      }

      const maintenance: RentalMaintenanceLogRecord = {
        id: maintId,
        business_id: businessId,
        branch_id: eq.branch_id,
        equipment_id: eq.id,
        contract_id: contractId,
        maintenance_type: maintenanceType,
        description,
        vendor_name: vendorName,
        parts_cost_minor: partsCostMinor,
        labor_cost_minor: laborCostMinor,
        tax_minor: taxMinor,
        total_cost_minor: totalCostMinor,
        tax_ty_cd: taxTyCd,
        payment_method: paymentMethod,
        meter_at_service: meterAtService,
        scheduled_date: scheduledDate,
        completed_date: completedDate,
        next_due_meter: nextDueMeter,
        next_due_date: nextDueDate,
        status: nextStatus,
        journal_id: journalId,
        idempotency_key: existingMaint?.idempotency_key || idempotencyKey,
        created_by: existingMaint?.created_by || actorUid,
        created_at: existingMaint?.created_at || nowIso,
        updated_at: nowIso,
      };

      const result = {
        ok: true,
        maintenance,
        equipment_status: nextEqStatus,
      };

      statements.push(
        env.DB.prepare(
          `INSERT INTO rental_maintenance_logs (
            id, business_id, branch_id, equipment_id, contract_id, maintenance_type, description,
            vendor_name, parts_cost_minor, labor_cost_minor, tax_minor, total_cost_minor, tax_ty_cd,
            payment_method, meter_at_service, scheduled_date, completed_date, next_due_meter, next_due_date,
            status, journal_id, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            maintenance_type = excluded.maintenance_type,
            description = excluded.description,
            vendor_name = excluded.vendor_name,
            parts_cost_minor = excluded.parts_cost_minor,
            labor_cost_minor = excluded.labor_cost_minor,
            tax_minor = excluded.tax_minor,
            total_cost_minor = excluded.total_cost_minor,
            tax_ty_cd = excluded.tax_ty_cd,
            payment_method = excluded.payment_method,
            meter_at_service = excluded.meter_at_service,
            scheduled_date = excluded.scheduled_date,
            completed_date = excluded.completed_date,
            next_due_meter = excluded.next_due_meter,
            next_due_date = excluded.next_due_date,
            status = excluded.status,
            journal_id = excluded.journal_id,
            updated_at = excluded.updated_at`
        ).bind(
          maintenance.id,
          maintenance.business_id,
          maintenance.branch_id,
          maintenance.equipment_id,
          maintenance.contract_id,
          maintenance.maintenance_type,
          maintenance.description,
          maintenance.vendor_name,
          maintenance.parts_cost_minor,
          maintenance.labor_cost_minor,
          maintenance.tax_minor,
          maintenance.total_cost_minor,
          maintenance.tax_ty_cd,
          maintenance.payment_method,
          maintenance.meter_at_service,
          maintenance.scheduled_date,
          maintenance.completed_date,
          maintenance.next_due_meter,
          maintenance.next_due_date,
          maintenance.status,
          maintenance.journal_id,
          maintenance.idempotency_key,
          maintenance.created_by,
          maintenance.created_at,
          maintenance.updated_at
        ),
        env.DB.prepare(
          `UPDATE rental_equipment
           SET status = ?,
               condition_grade = CASE WHEN ? = 'COMPLETED' AND condition_grade = 'NEEDS_REPAIR' THEN 'GOOD' ELSE condition_grade END,
               current_meter_reading = ?,
               next_maintenance_meter = COALESCE(?, next_maintenance_meter),
               next_maintenance_date = COALESCE(?, next_maintenance_date),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextEqStatus,
          nextStatus,
          Math.max(eq.current_meter_reading, meterAtService),
          nextStatus === 'COMPLETED' ? nextDueMeter : null,
          nextStatus === 'COMPLETED' ? nextDueDate : null,
          nowIso,
          businessId,
          branchId,
          eq.id
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'rental_maintenance_logs',
          maintenance.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, statements);
      return jsonResponse(result, existingMaint ? 200 : 201);
    });
  },
};
