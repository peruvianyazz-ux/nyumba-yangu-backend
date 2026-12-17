import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import {
  AgrovetDomainError,
  buildAgrovetBatchIntakeJournal,
  buildAgrovetBatchSaleJournal,
  buildAgrovetBatchWriteoffJournal,
  buildAgrovetCreditRepaymentJournal,
  buildAgrovetRecallReturnJournal,
  computeAgrovetReports,
  computeBatchSaleCheckAndTotals,
  computeSeasonalDemandView,
  evaluateBatchStatus,
  evaluateSeasonalCredits,
  resolveEffectiveAgrovetPolicy,
} from '../../../src/shared/agrovet/engine.ts';
import type {
  AgrovetBatchRecord,
  AgrovetBatchStatus,
  AgrovetBatchWriteoffRecord,
  AgrovetCashMethod,
  AgrovetCreditPaymentRecord,
  AgrovetFarmerRecord,
  AgrovetFarmerStatus,
  AgrovetFertiliserForm,
  AgrovetFertiliserStage,
  AgrovetIntakePaymentMethod,
  AgrovetLegalityStatus,
  AgrovetPlantingPlanRecord,
  AgrovetPolicyRuleKey,
  AgrovetPolicyRuleRecord,
  AgrovetProductCategory,
  AgrovetProductRecord,
  AgrovetRecallNotifStatus,
  AgrovetRecallNotificationRecord,
  AgrovetRecallRecord,
  AgrovetSalePaymentMethod,
  AgrovetSaleRecord,
  AgrovetSeasonalCreditRecord,
  AgrovetSeasonWindow,
  AgrovetSeedAltitudeZone,
  AgrovetStorageCondition,
  AgrovetVerificationStatus,
  AgrovetWriteoffReason,
} from '../../../src/shared/agrovet/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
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
  if (err instanceof AgrovetDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

function scopeAgrovetIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const safeOperation = cleanText(operation, 120) || 'operation';
  const safeBranch = cleanText(branchId, 64) || 'main';
  return `agrovet:${safeOperation}:${safeBranch}:${rawKey}`.slice(0, 240);
}

function assertAgrovetBranchMatch(
  auth: Awaited<ReturnType<typeof requireBusiness>>,
  resourceBranchId: string | null | undefined,
  requestedBranchId: string,
  resourceLabel: string
): void {
  const actualBranchId = cleanText(resourceBranchId, 64) || 'main';
  if (actualBranchId === requestedBranchId) return;

  try {
    resolveBranchId(auth, actualBranchId);
  } catch {
    throw new GuardError(404, 'AGROVET_RESOURCE_NOT_FOUND', `${resourceLabel} not found.`);
  }
  throw new GuardError(
    409,
    'AGROVET_BRANCH_CONFLICT',
    `${resourceLabel} belongs to another branch and cannot be reassigned.`
  );
}

const VALID_CATEGORIES = new Set<AgrovetProductCategory>([
  'SEED',
  'FERTILIZER',
  'AGROCHEMICAL',
  'VET_MEDICINE',
  'ANIMAL_FEED',
  'EQUIPMENT_IRRIGATION',
]);

const VALID_LEGALITY = new Set<AgrovetLegalityStatus>([
  'UNVERIFIED',
  'USER_DECLARED_PERMITTED',
  'RESTRICTED_USER_FLAGGED',
]);

const VALID_STORAGE = new Set<AgrovetStorageCondition>([
  'AMBIENT_DRY',
  'COOL_DRY_15_25C',
  'COLD_CHAIN_2_8C',
  'LOCKED_CHEMICAL_STORE',
  'FLAMMABLE_BUNKER',
]);

const VALID_ALTITUDE = new Set<AgrovetSeedAltitudeZone>([
  'HIGHLAND',
  'MID_ALTITUDE',
  'DRYLAND',
  'COASTAL',
  'UNIVERSAL',
]);

const VALID_FERT_FORM = new Set<AgrovetFertiliserForm>([
  'GRANULAR',
  'FOLIAR_LIQUID',
  'WATER_SOLUBLE',
  'ORGANIC',
]);

const VALID_FERT_STAGE = new Set<AgrovetFertiliserStage>([
  'PLANTING',
  'TOP_DRESSING',
  'FOLIAR_BLOOM',
  'ALL_STAGE',
]);

const VALID_SEASONS = new Set<AgrovetSeasonWindow>([
  'LONG_RAINS_MAM',
  'SHORT_RAINS_OND',
  'DRY_IRRIGATION',
  'ALL_YEAR',
]);

const VALID_INTAKE_METHODS = new Set<AgrovetIntakePaymentMethod>([
  'cash',
  'mpesa',
  'bank',
  'credit',
]);

const VALID_SALE_METHODS = new Set<AgrovetSalePaymentMethod>([
  'cash',
  'mpesa',
  'bank',
  'seasonal_credit',
]);

const VALID_CASH_METHODS = new Set<AgrovetCashMethod>(['cash', 'mpesa', 'bank']);
const VALID_FARMER_STATUS = new Set<AgrovetFarmerStatus>(['ACTIVE', 'CREDIT_HOLD', 'INACTIVE']);
const VALID_WRITEOFF_REASONS = new Set<AgrovetWriteoffReason>([
  'EXPIRED',
  'DAMAGED',
  'RECALLED_DISPOSAL',
  'COLD_CHAIN_FAILURE',
]);
const VALID_NOTIF_STATUS = new Set<AgrovetRecallNotifStatus>([
  'PENDING',
  'CONTACTED',
  'RETURNED_REPLACED',
  'UNREACHABLE',
]);
const VALID_POLICY_KEYS = new Set<AgrovetPolicyRuleKey>([
  'AGROVET_INPUT_VAT_RATE_BPS',
  'AGROVET_INPUT_VAT_TAX_TY_CD',
  'AGROVET_VET_VAT_RATE_BPS',
  'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
  'REQUIRE_PERMIT_NOTE_FOR_RESTRICTED',
  'HARVEST_CREDIT_GRACE_DAYS',
  'HARVEST_CREDIT_MAX_LIMIT_MINOR',
  'SEASONAL_DEMAND_SAFETY_BUFFER_BPS',
]);

function parseCashMethod(val: unknown, fallback: AgrovetCashMethod = 'mpesa'): AgrovetCashMethod {
  const s = String(val || fallback).trim().toLowerCase() as AgrovetCashMethod;
  return VALID_CASH_METHODS.has(s) ? s : fallback;
}

function parseIntakeMethod(
  val: unknown,
  fallback: AgrovetIntakePaymentMethod = 'mpesa'
): AgrovetIntakePaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as AgrovetIntakePaymentMethod;
  return VALID_INTAKE_METHODS.has(s) ? s : fallback;
}

function parseSaleMethod(
  val: unknown,
  fallback: AgrovetSalePaymentMethod = 'mpesa'
): AgrovetSalePaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as AgrovetSalePaymentMethod;
  return VALID_SALE_METHODS.has(s) ? s : fallback;
}

function parseSeason(val: unknown, fallback: AgrovetSeasonWindow = 'LONG_RAINS_MAM'): AgrovetSeasonWindow {
  const s = String(val || fallback).trim().toUpperCase() as AgrovetSeasonWindow;
  return VALID_SEASONS.has(s) ? s : fallback;
}

function parseStorage(
  val: unknown,
  fallback: AgrovetStorageCondition = 'AMBIENT_DRY'
): AgrovetStorageCondition {
  const s = String(val || fallback).trim().toUpperCase() as AgrovetStorageCondition;
  return VALID_STORAGE.has(s) ? s : fallback;
}

function clampNonNegInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.round(n));
}

function parseOptionalInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : null;
}

async function ensureAgrovetCoaAndPolicySeeds(
  db: Env['DB'],
  businessId: string,
  branchId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1125', 'Farmer Seasonal Credit Receivables', 'ASSET', 'DEBIT', '1100', 'receivable'],
    ['1210', 'Agrovet Seeds, Inputs & Vet Stock', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['4028', 'Agrovet Farm Inputs & Vet Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['5028', 'Agrovet Farm Inputs & Vet COGS', 'EXPENSE', 'DEBIT', '5000', 'cogs'],
    ['5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', '5000', 'cogs'],
  ];

  const stmts: D1Statement[] = accts.map(([code, name, type, side, parentCode, subtype]) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'agrovet', 1, 1, 1, ?)`
      )
      .bind(businessId, code, name, type, side, subtype, nowIso)
  );

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_system_roles (
          business_id, role_key, account_code, verification_status, updated_at
        ) VALUES (?, 'agrovet_receivables', '1125', 'NEEDS_VERIFICATION', ?)`
      )
      .bind(businessId, nowIso)
  );

  const policySeeds: Array<[AgrovetPolicyRuleKey, number, string | null, string]> = [
    [
      'AGROVET_INPUT_VAT_RATE_BPS',
      0,
      null,
      'Effective-dated input tax rate in bps; business must verify applicable KRA schedule per item (NEEDS_VERIFICATION)',
    ],
    [
      'AGROVET_INPUT_VAT_TAX_TY_CD',
      0,
      'D',
      'Effective-dated eTIMS tax classification code; business must verify before OSCU submission (NEEDS_VERIFICATION)',
    ],
    [
      'AGROVET_VET_VAT_RATE_BPS',
      0,
      null,
      'Effective-dated veterinary medicine tax rate in bps (NEEDS_VERIFICATION)',
    ],
    [
      'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      45,
      null,
      'Days before expiry to flag near-expiry seed/vet stock (NEEDS_VERIFICATION)',
    ],
    [
      'REQUIRE_PERMIT_NOTE_FOR_RESTRICTED',
      1,
      null,
      'Require user-recorded buyer ID or permit note on restricted products (NEEDS_VERIFICATION)',
    ],
    [
      'HARVEST_CREDIT_GRACE_DAYS',
      14,
      null,
      'Post-harvest grace window in days before seasonal credit becomes overdue (NEEDS_VERIFICATION)',
    ],
    [
      'HARVEST_CREDIT_MAX_LIMIT_MINOR',
      10_000_000,
      null,
      'Default seasonal farmer credit cap in minor units (KES 100,000; NEEDS_VERIFICATION)',
    ],
    [
      'SEASONAL_DEMAND_SAFETY_BUFFER_BPS',
      1500,
      null,
      'Seasonal planting demand safety buffer in bps (15.00%; NEEDS_VERIFICATION)',
    ],
  ];

  if (branchId === 'main') {
    for (const [key, valInt, textVal, note] of policySeeds) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO agrovet_policy_rules (
              id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
            ) VALUES (?, ?, 'main', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, 'system_seed', ?, ?)`
          )
          .bind(
            `agpol_${key.toLowerCase()}_${businessId}`,
            businessId,
            key,
            valInt,
            textVal,
            note,
            nowIso,
            nowIso
          )
      );
    }
  
  }

  await runBatches(db, stmts);
}

async function loadAgrovetPolicyRules(
  db: Env['DB'],
  businessId: string,
  branchId: string
): Promise<AgrovetPolicyRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
       FROM agrovet_policy_rules
       WHERE business_id IN (?, '*') AND branch_id IN (?, 'main', '*')
       ORDER BY effective_from DESC
       LIMIT 120`
    )
    .bind(businessId, branchId)
    .all<AgrovetPolicyRuleRecord>()
    .catch(() => ({ results: [] as AgrovetPolicyRuleRecord[] }));
  return res.results || [];
}

export const agrovetModule: WorkerModule = {
  name: 'agrovet',
  register(router) {
    // 1. Bootstrap full Agrovet & Farm Inputs ERP workspace
    router.get('/api/v2/agrovet/bootstrap', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const businessId = resolveBusinessId(auth, ctx.url.searchParams.get('business_id'));
        const branchId = resolveBranchId(auth, ctx.url.searchParams.get('branch_id'));
        requirePermission(auth, 'reports.view', branchId);
        const asOfDate = cleanText(ctx.url.searchParams.get('as_of_date'), 16) || todayIsoDate();

        await ensureAgrovetCoaAndPolicySeeds(ctx.env.DB, businessId, branchId);

        const [
          policies,
          productsRes,
          batchesRes,
          farmersRes,
          salesRes,
          recallsRes,
          notifsRes,
          creditsRes,
          paymentsRes,
          writeoffsRes,
          plansRes,
        ] = await Promise.all([
          loadAgrovetPolicyRules(ctx.env.DB, businessId, branchId),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_products WHERE business_id = ? AND branch_id = ? ORDER BY product_name ASC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<AgrovetProductRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_batches WHERE business_id = ? AND branch_id = ? ORDER BY expiry_date ASC, created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<AgrovetBatchRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_farmers WHERE business_id = ? AND branch_id = ? ORDER BY full_name ASC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<AgrovetFarmerRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_sales WHERE business_id = ? AND branch_id = ? ORDER BY sale_date DESC, created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<AgrovetSaleRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_recalls WHERE business_id = ? AND branch_id = ? ORDER BY recall_date DESC, created_at DESC LIMIT 120`
          )
            .bind(businessId, branchId)
            .all<AgrovetRecallRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_recall_notifications WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<AgrovetRecallNotificationRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? ORDER BY expected_harvest_date ASC, created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<AgrovetSeasonalCreditRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_credit_payments WHERE business_id = ? AND branch_id = ? ORDER BY payment_date DESC, created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<AgrovetCreditPaymentRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_batch_writeoffs WHERE business_id = ? AND branch_id = ? ORDER BY writeoff_date DESC, created_at DESC LIMIT 150`
          )
            .bind(businessId, branchId)
            .all<AgrovetBatchWriteoffRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_planting_plans WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 200`
          )
            .bind(businessId, branchId)
            .all<AgrovetPlantingPlanRecord>(),
        ]);

        const resolvedPolicy = resolveEffectiveAgrovetPolicy(
          policies,
          businessId,
          branchId,
          asOfDate
        );

        const products = productsRes.results || [];
        const batches = (batchesRes.results || []).map((b) => ({
          ...b,
          status: evaluateBatchStatus({
            expiry_date: b.expiry_date,
            remaining_qty: Number(b.remaining_qty || 0),
            current_status: b.status,
            near_expiry_alert_days: resolvedPolicy.agrovet_near_expiry_alert_days,
            as_of_date: asOfDate,
          }),
        }));
        const farmers = farmersRes.results || [];
        const sales = salesRes.results || [];
        const recalls = recallsRes.results || [];
        const recallNotifications = notifsRes.results || [];

        const rawCredits = creditsRes.results || [];
        const creditPatchMap = new Map(
          evaluateSeasonalCredits(rawCredits, asOfDate).map((p) => [p.credit_id, p.status])
        );
        const seasonalCredits = rawCredits.map((c) => ({
          ...c,
          status: creditPatchMap.get(c.id) || c.status,
        }));

        const creditPayments = paymentsRes.results || [];
        const writeoffs = writeoffsRes.results || [];
        const plantingPlans = plansRes.results || [];

        const seasonalDemand = computeSeasonalDemandView({
          products,
          batches,
          farmers,
          sales,
          planting_plans: plantingPlans,
          policy: resolvedPolicy,
        });

        const summary = computeAgrovetReports({
          products,
          batches,
          farmers,
          sales,
          recalls,
          recall_notifications: recallNotifications,
          seasonal_credits: seasonalCredits,
          writeoffs,
          resolved_policy: resolvedPolicy,
        });

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            branch_id: branchId,
            resolved_policy: resolvedPolicy,
            policies,
            products,
            batches,
            farmers,
            sales,
            recalls,
            recall_notifications: recallNotifications,
            seasonal_credits: seasonalCredits,
            credit_payments: creditPayments,
            writeoffs,
            planting_plans: plantingPlans,
            seasonal_demand: seasonalDemand,
            summary,
          },
          200
        );
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 2. Create or update agricultural product (empty user-supplied registration/legality defaults)
    router.post('/api/v2/agrovet/products', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);

        const productName = cleanText(body.product_name, 120);
        if (!productName) {
          throw new GuardError(400, 'MISSING_PRODUCT_NAME', 'Product name is required.');
        }

        const catRaw = String(body.category || 'SEED').trim().toUpperCase() as AgrovetProductCategory;
        if (!VALID_CATEGORIES.has(catRaw)) {
          throw new GuardError(400, 'INVALID_CATEGORY', 'Unsupported agricultural product category.');
        }

        const productCode =
          cleanText(body.product_code, 40)?.toUpperCase() || genCode('AGP');
        const unitName = cleanText(body.unit_name, 32) || 'bag';
        const packSizeLabel = cleanText(body.pack_size_label, 48);
        const brand = cleanText(body.manufacturer_or_brand, 80);

        // User-supplied registration & legality fields ONLY; never ship prefilled numbers
        const registrationBody = cleanText(body.registration_body, 64) || '';
        const registrationNo = cleanText(body.registration_no, 80) || '';
        const legRaw = String(body.legality_status || 'UNVERIFIED')
          .trim()
          .toUpperCase() as AgrovetLegalityStatus;
        const legalityStatus: AgrovetLegalityStatus = VALID_LEGALITY.has(legRaw)
          ? legRaw
          : 'UNVERIFIED';

        const verificationStatus: AgrovetVerificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const restrictedFlag =
          body.restricted_flag === true ||
          body.restricted_flag === 1 ||
          legalityStatus === 'RESTRICTED_USER_FLAGGED'
            ? 1
            : 0;
        const permitRequired =
          body.permit_required === true || body.permit_required === 1 ? 1 : 0;
        const restrictionNote = cleanText(body.restriction_note, 240);

        const storageCondition = parseStorage(body.storage_condition, 'AMBIENT_DRY');
        const storageInstructions = cleanText(body.storage_instructions, 200);

        const seedCrop = cleanText(body.seed_crop, 60);
        const seedVariety = cleanText(body.seed_variety, 60);
        const seedMaturityDays = parseOptionalInt(body.seed_maturity_days);
        const altRaw = body.seed_altitude_zone
          ? (String(body.seed_altitude_zone).trim().toUpperCase() as AgrovetSeedAltitudeZone)
          : null;
        const seedAltitudeZone = altRaw && VALID_ALTITUDE.has(altRaw) ? altRaw : null;
        const seedGermPct = parseOptionalInt(body.seed_germination_pct);
        const seedRateX100 = clampNonNegInt(body.seed_rate_kg_per_acre_x100, 0);

        const npkRatio = cleanText(body.npk_ratio, 32);
        const fFormRaw = body.fertiliser_form
          ? (String(body.fertiliser_form).trim().toUpperCase() as AgrovetFertiliserForm)
          : null;
        const fertiliserForm = fFormRaw && VALID_FERT_FORM.has(fFormRaw) ? fFormRaw : null;
        const bagWeightX100 = clampNonNegInt(body.bag_weight_kg_x100, 0);
        const fStageRaw = body.application_stage
          ? (String(body.application_stage).trim().toUpperCase() as AgrovetFertiliserStage)
          : null;
        const applicationStage = fStageRaw && VALID_FERT_STAGE.has(fStageRaw) ? fStageRaw : null;

        const activeIngredient = cleanText(body.active_ingredient, 100);
        const targetSpecies = cleanText(body.target_species_or_crop, 100);
        const withdrawalNote = cleanText(body.withdrawal_phi_note, 180);

        const preferredSeason = parseSeason(body.preferred_season, 'ALL_YEAR');
        const defaultCostMinor = clampNonNegInt(body.default_cost_minor, 0);
        const defaultPriceMinor = clampNonNegInt(body.default_price_minor, 0);
        const applyVat = body.apply_vat === true || body.apply_vat === 1 ? 1 : 0;
        const reorderLevelQty = clampNonNegInt(body.reorder_level_qty, 5);
        const active = body.active === false || body.active === 0 ? 0 : 1;

        const nowIso = new Date().toISOString();
        const requestedId = cleanText(body.id, 64);
        let existing: AgrovetProductRecord | null = null;
        if (requestedId) {
          existing = await ctx.env.DB.prepare(
            `SELECT * FROM agrovet_products WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, requestedId)
            .first<AgrovetProductRecord>();
          if (!existing) {
            throw new GuardError(404, 'PRODUCT_NOT_FOUND', 'Agricultural product not found.');
          }
          assertAgrovetBranchMatch(auth, existing.branch_id, branchId, 'Agricultural product');
        }

        const idempotencyKey = scopeAgrovetIdempotencyKey(
          existing ? `product:${existing.id}` : 'product:create',
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const productId = existing ? existing.id : nextId('agprod');
        const record: AgrovetProductRecord = {
          id: productId,
          business_id: businessId,
          branch_id: existing?.branch_id || branchId,
          product_code: existing ? existing.product_code : productCode,
          product_name: productName,
          category: catRaw,
          unit_name: unitName,
          pack_size_label: packSizeLabel,
          manufacturer_or_brand: brand,
          registration_body: registrationBody,
          registration_no: registrationNo,
          legality_status: legalityStatus,
          verification_status: verificationStatus,
          restricted_flag: restrictedFlag,
          permit_required: permitRequired,
          restriction_note: restrictionNote,
          storage_condition: storageCondition,
          storage_instructions: storageInstructions,
          seed_crop: seedCrop,
          seed_variety: seedVariety,
          seed_maturity_days: seedMaturityDays,
          seed_altitude_zone: seedAltitudeZone,
          seed_germination_pct: seedGermPct,
          seed_rate_kg_per_acre_x100: seedRateX100,
          npk_ratio: npkRatio,
          fertiliser_form: fertiliserForm,
          bag_weight_kg_x100: bagWeightX100,
          application_stage: applicationStage,
          active_ingredient: activeIngredient,
          target_species_or_crop: targetSpecies,
          withdrawal_phi_note: withdrawalNote,
          preferred_season: preferredSeason,
          default_cost_minor: defaultCostMinor,
          default_price_minor: defaultPriceMinor,
          apply_vat: applyVat,
          reorder_level_qty: reorderLevelQty,
          active,
          idempotency_key: existing ? existing.idempotency_key : idempotencyKey,
          created_by: existing ? existing.created_by : effectiveActorUid(auth),
          created_at: existing ? existing.created_at : nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, product: record };

        const stmt = existing
          ? ctx.env.DB.prepare(
              `UPDATE agrovet_products SET
                product_name = ?, category = ?, unit_name = ?, pack_size_label = ?,
                manufacturer_or_brand = ?, registration_body = ?, registration_no = ?,
                legality_status = ?, verification_status = ?, restricted_flag = ?,
                permit_required = ?, restriction_note = ?, storage_condition = ?,
                storage_instructions = ?, seed_crop = ?, seed_variety = ?,
                seed_maturity_days = ?, seed_altitude_zone = ?, seed_germination_pct = ?,
                seed_rate_kg_per_acre_x100 = ?, npk_ratio = ?, fertiliser_form = ?,
                bag_weight_kg_x100 = ?, application_stage = ?, active_ingredient = ?,
                target_species_or_crop = ?, withdrawal_phi_note = ?, preferred_season = ?,
                default_cost_minor = ?, default_price_minor = ?, apply_vat = ?,
                reorder_level_qty = ?, active = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              record.product_name,
              record.category,
              record.unit_name,
              record.pack_size_label,
              record.manufacturer_or_brand,
              record.registration_body,
              record.registration_no,
              record.legality_status,
              record.verification_status,
              record.restricted_flag,
              record.permit_required,
              record.restriction_note,
              record.storage_condition,
              record.storage_instructions,
              record.seed_crop,
              record.seed_variety,
              record.seed_maturity_days,
              record.seed_altitude_zone,
              record.seed_germination_pct,
              record.seed_rate_kg_per_acre_x100,
              record.npk_ratio,
              record.fertiliser_form,
              record.bag_weight_kg_x100,
              record.application_stage,
              record.active_ingredient,
              record.target_species_or_crop,
              record.withdrawal_phi_note,
              record.preferred_season,
              record.default_cost_minor,
              record.default_price_minor,
              record.apply_vat,
              record.reorder_level_qty,
              record.active,
              record.updated_at,
              businessId,
              branchId,
              record.id
            )
          : ctx.env.DB.prepare(
              `INSERT INTO agrovet_products (
                id, business_id, branch_id, product_code, product_name, category, unit_name,
                pack_size_label, manufacturer_or_brand, registration_body, registration_no,
                legality_status, verification_status, restricted_flag, permit_required,
                restriction_note, storage_condition, storage_instructions, seed_crop,
                seed_variety, seed_maturity_days, seed_altitude_zone, seed_germination_pct,
                seed_rate_kg_per_acre_x100, npk_ratio, fertiliser_form, bag_weight_kg_x100,
                application_stage, active_ingredient, target_species_or_crop,
                withdrawal_phi_note, preferred_season, default_cost_minor, default_price_minor,
                apply_vat, reorder_level_qty, active, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              record.id,
              record.business_id,
              record.branch_id,
              record.product_code,
              record.product_name,
              record.category,
              record.unit_name,
              record.pack_size_label,
              record.manufacturer_or_brand,
              record.registration_body,
              record.registration_no,
              record.legality_status,
              record.verification_status,
              record.restricted_flag,
              record.permit_required,
              record.restriction_note,
              record.storage_condition,
              record.storage_instructions,
              record.seed_crop,
              record.seed_variety,
              record.seed_maturity_days,
              record.seed_altitude_zone,
              record.seed_germination_pct,
              record.seed_rate_kg_per_acre_x100,
              record.npk_ratio,
              record.fertiliser_form,
              record.bag_weight_kg_x100,
              record.application_stage,
              record.active_ingredient,
              record.target_species_or_crop,
              record.withdrawal_phi_note,
              record.preferred_season,
              record.default_cost_minor,
              record.default_price_minor,
              record.apply_vat,
              record.reorder_level_qty,
              record.active,
              record.idempotency_key,
              record.created_by,
              record.created_at,
              record.updated_at
            );

        await runBatches(ctx.env.DB, [
          stmt,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_products',
            record.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: existing ? 'AGROVET_PRODUCT_UPDATED' : 'AGROVET_PRODUCT_CREATED',
          entityType: 'agrovet_products',
          entityId: record.id,
          actorUid: effectiveActorUid(auth),
          payload: {
            product_code: record.product_code,
            category: record.category,
            restricted_flag: record.restricted_flag,
            verification_status: record.verification_status,
          },
        }).catch(() => undefined);

        return jsonResponse(result, existing ? 200 : 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 3. Receive batch / lot stock (with expiry, storage condition & balanced 1210 journal)
    router.post('/api/v2/agrovet/batches', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        requirePermission(auth, 'ledger.post', branchId);

        const productId = cleanText(body.product_id, 64);
        if (!productId) {
          throw new GuardError(400, 'MISSING_PRODUCT_ID', 'Product is required.');
        }

        const product = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_products WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, productId)
          .first<AgrovetProductRecord>();
        if (!product) {
          throw new GuardError(404, 'PRODUCT_NOT_FOUND', 'Agricultural product not found.');
        }
        assertAgrovetBranchMatch(auth, product.branch_id, branchId, 'Agricultural product');

        const idempotencyKey = scopeAgrovetIdempotencyKey(`batch:${product.id}`, branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        await ensureAgrovetCoaAndPolicySeeds(ctx.env.DB, businessId, branchId);

        const batchNo = cleanText(body.batch_no, 64)?.toUpperCase();
        const lotNo = cleanText(body.lot_no, 64)?.toUpperCase() || '';
        const expiryDate = cleanText(body.expiry_date, 16);
        if (!batchNo || !expiryDate) {
          throw new GuardError(400, 'MISSING_BATCH_FIELDS', 'Batch number and expiry date are required.');
        }

        const initialQty = clampNonNegInt(body.initial_qty, 0);
        if (initialQty <= 0) {
          throw new GuardError(400, 'INVALID_QTY', 'Initial batch quantity must be at least 1.');
        }

        const unitCostMinor = clampNonNegInt(
          body.unit_cost_minor,
          product.default_cost_minor || 0
        );
        const unitPriceMinor = clampNonNegInt(
          body.unit_price_minor,
          product.default_price_minor || 0
        );
        const totalCostMinor = initialQty * unitCostMinor;
        const paymentMethod = parseIntakeMethod(body.payment_method, 'mpesa');
        const receivedDate = cleanText(body.received_date, 16) || todayIsoDate();
        const manufactureDate = cleanText(body.manufacture_date, 16);
        const storageCondition = parseStorage(
          body.storage_condition,
          product.storage_condition
        );
        const storageLocation = cleanText(body.storage_location, 80);
        const supplierName = cleanText(body.supplier_name, 100);
        const notes = cleanText(body.notes, 240);

        const policies = await loadAgrovetPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveAgrovetPolicy(policies, businessId, branchId, receivedDate);
        const status = evaluateBatchStatus({
          expiry_date: expiryDate,
          remaining_qty: initialQty,
          current_status: 'ACTIVE',
          near_expiry_alert_days: policy.agrovet_near_expiry_alert_days,
          as_of_date: receivedDate,
        });

        const batchId = nextId('agbat');
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();

        const journalInput = buildAgrovetBatchIntakeJournal({
          journal_id: makeJournalId('ag_int'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: receivedDate,
          batch_id: batchId,
          batch_no: batchNo,
          product_name: product.product_name,
          total_cost_minor: totalCostMinor,
          payment_method: paymentMethod,
          created_by: actorUid,
        });

        let journalId: string | null = null;
        let journalStatements: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `jrn_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          journalStatements = posted.statements;
        }

        const batchRecord: AgrovetBatchRecord = {
          id: batchId,
          business_id: businessId,
          branch_id: branchId,
          product_id: product.id,
          batch_no: batchNo,
          lot_no: lotNo,
          supplier_name: supplierName,
          received_date: receivedDate,
          manufacture_date: manufactureDate,
          expiry_date: expiryDate,
          storage_condition: storageCondition,
          storage_location: storageLocation,
          initial_qty: initialQty,
          remaining_qty: initialQty,
          unit_cost_minor: unitCostMinor,
          unit_price_minor: unitPriceMinor,
          total_cost_minor: totalCostMinor,
          payment_method: paymentMethod,
          status,
          recall_id: null,
          intake_journal_id: journalId,
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, batch: batchRecord, journal_id: journalId };

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_batches (
              id, business_id, branch_id, product_id, batch_no, lot_no, supplier_name,
              received_date, manufacture_date, expiry_date, storage_condition, storage_location,
              initial_qty, remaining_qty, unit_cost_minor, unit_price_minor, total_cost_minor,
              payment_method, status, recall_id, intake_journal_id, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
          ).bind(
            batchRecord.id,
            batchRecord.business_id,
            batchRecord.branch_id,
            batchRecord.product_id,
            batchRecord.batch_no,
            batchRecord.lot_no,
            batchRecord.supplier_name,
            batchRecord.received_date,
            batchRecord.manufacture_date,
            batchRecord.expiry_date,
            batchRecord.storage_condition,
            batchRecord.storage_location,
            batchRecord.initial_qty,
            batchRecord.remaining_qty,
            batchRecord.unit_cost_minor,
            batchRecord.unit_price_minor,
            batchRecord.total_cost_minor,
            batchRecord.payment_method,
            batchRecord.status,
            batchRecord.intake_journal_id,
            batchRecord.notes,
            batchRecord.idempotency_key,
            batchRecord.created_by,
            batchRecord.created_at,
            batchRecord.updated_at
          ),
          ...journalStatements,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_batches',
            batchRecord.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_BATCH_RECEIVED',
          entityType: 'agrovet_batches',
          entityId: batchRecord.id,
          actorUid,
          payload: {
            product_id: product.id,
            batch_no: batchRecord.batch_no,
            expiry_date: batchRecord.expiry_date,
            initial_qty: batchRecord.initial_qty,
          },
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 4. Quarantine / Unquarantine batch (recalled batches remain locked)
    router.post('/api/v2/agrovet/batches/:id/status', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const batchId = ctx.params.id;

        const batch = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_batches WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, batchId)
          .first<AgrovetBatchRecord>();
        if (!batch) {
          throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
        }
        assertAgrovetBranchMatch(auth, batch.branch_id, branchId, 'Batch');
        const idempotencyKey = scopeAgrovetIdempotencyKey(`batch-status:${batch.id}`, branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        if (batch.status === 'RECALLED' || batch.recall_id) {
          throw new GuardError(
            409,
            'BATCH_RECALLED_LOCKED',
            `Batch ${batch.batch_no} is under recall and cannot be returned to active stock.`
          );
        }

        const requested = String(body.status || 'QUARANTINED').trim().toUpperCase();
        const policies = await loadAgrovetPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveAgrovetPolicy(policies, businessId, branchId);
        const nextStatus: AgrovetBatchStatus =
          requested === 'QUARANTINED'
            ? 'QUARANTINED'
            : evaluateBatchStatus({
                expiry_date: batch.expiry_date,
                remaining_qty: batch.remaining_qty,
                current_status: 'ACTIVE',
                near_expiry_alert_days: policy.agrovet_near_expiry_alert_days,
              });

        const nowIso = new Date().toISOString();
        const result = { ok: true, batch_id: batch.id, status: nextStatus };

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `UPDATE agrovet_batches SET status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nextStatus, nowIso, businessId, branchId, batch.id),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_batches',
            batch.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_BATCH_STATUS_CHANGED',
          entityType: 'agrovet_batches',
          entityId: batch.id,
          actorUid: effectiveActorUid(auth),
          payload: { batch_no: batch.batch_no, status: nextStatus },
        }).catch(() => undefined);

        return jsonResponse(result, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 5. Write off expired / damaged / recalled batch stock (5105 DR / 1210 CR)
    router.post('/api/v2/agrovet/batches/:id/writeoff', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        requirePermission(auth, 'ledger.post', branchId);
        const batchId = ctx.params.id;

        const batch = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_batches WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, batchId)
          .first<AgrovetBatchRecord>();
        if (!batch) {
          throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
        }
        assertAgrovetBranchMatch(auth, batch.branch_id, branchId, 'Batch');
        const idempotencyKey = scopeAgrovetIdempotencyKey(`batch-writeoff:${batch.id}`, branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        await ensureAgrovetCoaAndPolicySeeds(ctx.env.DB, businessId, branchId);

        const qty = clampNonNegInt(body.qty, batch.remaining_qty);
        if (qty <= 0 || qty > batch.remaining_qty) {
          throw new GuardError(
            409,
            'INVALID_WRITEOFF_QTY',
            `Write-off quantity (${qty}) must be between 1 and remaining stock (${batch.remaining_qty}).`
          );
        }

        const reasonRaw = String(body.reason_code || 'EXPIRED')
          .trim()
          .toUpperCase() as AgrovetWriteoffReason;
        const reasonCode: AgrovetWriteoffReason = VALID_WRITEOFF_REASONS.has(reasonRaw)
          ? reasonRaw
          : 'EXPIRED';
        const writeoffDate = cleanText(body.writeoff_date, 16) || todayIsoDate();
        const notes = cleanText(body.notes, 240);
        const lossMinor = qty * Math.max(0, batch.unit_cost_minor);

        const policies = await loadAgrovetPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveAgrovetPolicy(policies, businessId, branchId, writeoffDate);
        const newRemaining = batch.remaining_qty - qty;
        const nextStatus: AgrovetBatchStatus =
          batch.status === 'RECALLED'
            ? 'RECALLED'
            : evaluateBatchStatus({
                expiry_date: batch.expiry_date,
                remaining_qty: newRemaining,
                current_status: batch.status,
                near_expiry_alert_days: policy.agrovet_near_expiry_alert_days,
                as_of_date: writeoffDate,
              });

        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();
        const writeoffId = nextId('agwo');
        const writeoffNo = genCode('AGW');

        const journalInput = buildAgrovetBatchWriteoffJournal({
          journal_id: makeJournalId('ag_wo'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: writeoffDate,
          writeoff_id: writeoffId,
          writeoff_no: writeoffNo,
          batch_id: batch.id,
          batch_no: batch.batch_no,
          reason_code: reasonCode,
          loss_value_minor: lossMinor,
          created_by: actorUid,
        });

        let journalId: string | null = null;
        let journalStatements: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `jrn_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          journalStatements = posted.statements;
        }

        const writeoffRecord: AgrovetBatchWriteoffRecord = {
          id: writeoffId,
          business_id: businessId,
          branch_id: branchId,
          writeoff_no: writeoffNo,
          batch_id: batch.id,
          product_id: batch.product_id,
          writeoff_date: writeoffDate,
          qty,
          unit_cost_minor: batch.unit_cost_minor,
          loss_value_minor: lossMinor,
          reason_code: reasonCode,
          journal_id: journalId,
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        const result = {
          ok: true,
          writeoff: writeoffRecord,
          new_remaining_qty: newRemaining,
          next_status: nextStatus,
          journal_id: journalId,
        };

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_batch_writeoffs (
              id, business_id, branch_id, writeoff_no, batch_id, product_id, writeoff_date,
              qty, unit_cost_minor, loss_value_minor, reason_code, journal_id, notes,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            writeoffRecord.id,
            writeoffRecord.business_id,
            writeoffRecord.branch_id,
            writeoffRecord.writeoff_no,
            writeoffRecord.batch_id,
            writeoffRecord.product_id,
            writeoffRecord.writeoff_date,
            writeoffRecord.qty,
            writeoffRecord.unit_cost_minor,
            writeoffRecord.loss_value_minor,
            writeoffRecord.reason_code,
            writeoffRecord.journal_id,
            writeoffRecord.notes,
            writeoffRecord.idempotency_key,
            writeoffRecord.created_by,
            writeoffRecord.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE agrovet_batches SET remaining_qty = ?, status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newRemaining, nextStatus, nowIso, businessId, branchId, batch.id),
          ...journalStatements,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_batch_writeoffs',
            writeoffRecord.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_BATCH_WRITEOFF',
          entityType: 'agrovet_batch_writeoffs',
          entityId: writeoffRecord.id,
          actorUid,
          payload: { batch_no: batch.batch_no, qty, loss_value_minor: lossMinor, reason_code: reasonCode },
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 6. Record traceable batch-to-customer sale (blocks RECALLED/QUARANTINED/EXPIRED batches + supports seasonal credit)
    router.post('/api/v2/agrovet/sales', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'sales.create', branchId);
        requirePermission(auth, 'ledger.post', branchId);

        const batchId = cleanText(body.batch_id, 64);
        if (!batchId) {
          throw new GuardError(400, 'MISSING_BATCH_ID', 'Batch selection is required for traceability.');
        }

        const batch = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_batches WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, batchId)
          .first<AgrovetBatchRecord>();
        if (!batch) {
          throw new GuardError(404, 'BATCH_NOT_FOUND', 'Selected batch not found.');
        }
        assertAgrovetBranchMatch(auth, batch.branch_id, branchId, 'Batch');

        const product = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_products WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, batch.product_id)
          .first<AgrovetProductRecord>();
        if (!product) {
          throw new GuardError(404, 'PRODUCT_NOT_FOUND', 'Product for this batch not found.');
        }
        assertAgrovetBranchMatch(auth, product.branch_id, branchId, 'Agricultural product');

        const farmerId = cleanText(body.farmer_id, 64);
        let farmer: AgrovetFarmerRecord | null = null;
        if (farmerId) {
          farmer = await ctx.env.DB.prepare(
            `SELECT * FROM agrovet_farmers WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, farmerId)
            .first<AgrovetFarmerRecord>();
          if (!farmer) {
            throw new GuardError(404, 'FARMER_NOT_FOUND', 'Selected farmer record not found.');
          }
          assertAgrovetBranchMatch(auth, farmer.branch_id, branchId, 'Farmer');
        }

        const idempotencyKey = scopeAgrovetIdempotencyKey(
          `sale:${batch.id}:${farmer?.id || 'walk-in'}`,
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        await ensureAgrovetCoaAndPolicySeeds(ctx.env.DB, businessId, branchId);

        const customerName =
          cleanText(body.customer_name, 100) || farmer?.full_name || null;
        if (!customerName) {
          throw new GuardError(400, 'MISSING_CUSTOMER_NAME', 'Customer or farmer name is required.');
        }
        const customerPhone = cleanText(body.customer_phone, 40) || farmer?.phone || null;
        const customerIdNo =
          cleanText(body.customer_id_no, 48) || farmer?.national_id_or_ref || null;
        const permitRefNote = cleanText(body.permit_ref_note, 180);
        const saleDate = cleanText(body.sale_date, 16) || todayIsoDate();
        const paymentMethod = parseSaleMethod(body.payment_method, 'mpesa');
        const seasonCode = parseSeason(
          body.season_code,
          farmer?.preferred_season || product.preferred_season
        );
        const qty = clampNonNegInt(body.qty, 0);
        const overrideUnitPrice =
          body.unit_price_minor !== undefined
            ? clampNonNegInt(body.unit_price_minor, 0)
            : undefined;
        const expectedHarvestDate = cleanText(body.expected_harvest_date, 16);
        const cropName = cleanText(body.crop_name, 80) || farmer?.primary_crops || product.seed_crop;
        const notes = cleanText(body.notes, 240);

        const policies = await loadAgrovetPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveAgrovetPolicy(policies, businessId, branchId, saleDate);

        const calc = computeBatchSaleCheckAndTotals({
          product,
          batch,
          qty,
          unit_price_minor: overrideUnitPrice,
          payment_method: paymentMethod,
          farmer,
          customer_name: customerName,
          customer_id_no: customerIdNo,
          permit_ref_note: permitRefNote,
          expected_harvest_date: expectedHarvestDate,
          sale_date: saleDate,
          policy,
        });

        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();
        const saleId = nextId('agsale');
        const saleNo = genCode('AGS');
        const creditId = paymentMethod === 'seasonal_credit' ? nextId('agcrd') : null;
        const creditNo = paymentMethod === 'seasonal_credit' ? genCode('AGC') : null;

        const journalInput = buildAgrovetBatchSaleJournal({
          journal_id: makeJournalId('ag_sal'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: saleDate,
          sale_id: saleId,
          sale_no: saleNo,
          batch_id: batch.id,
          batch_no: batch.batch_no,
          customer_name: customerName,
          subtotal_minor: calc.subtotal_minor,
          tax_minor: calc.tax_minor,
          total_minor: calc.total_minor,
          cogs_minor: calc.cogs_minor,
          payment_method: paymentMethod,
          created_by: actorUid,
        });

        let journalId: string | null = null;
        let journalStatements: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `jrn_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          journalStatements = posted.statements;
        }

        const saleRecord: AgrovetSaleRecord = {
          id: saleId,
          business_id: businessId,
          branch_id: branchId,
          sale_no: saleNo,
          sale_date: saleDate,
          product_id: product.id,
          batch_id: batch.id,
          batch_no: batch.batch_no,
          lot_no: batch.lot_no,
          farmer_id: farmer?.id || null,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_id_no: customerIdNo,
          permit_ref_note: permitRefNote,
          qty,
          unit_price_minor: calc.unit_price_minor,
          subtotal_minor: calc.subtotal_minor,
          tax_minor: calc.tax_minor,
          total_minor: calc.total_minor,
          cogs_minor: calc.cogs_minor,
          payment_method: paymentMethod,
          season_code: seasonCode,
          credit_id: creditId,
          journal_id: journalId,
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        let creditRecord: AgrovetSeasonalCreditRecord | null = null;
        const stmts: D1Statement[] = [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_sales (
              id, business_id, branch_id, sale_no, sale_date, product_id, batch_id,
              batch_no, lot_no, farmer_id, customer_name, customer_phone, customer_id_no,
              permit_ref_note, qty, unit_price_minor, subtotal_minor, tax_minor, total_minor,
              cogs_minor, payment_method, season_code, credit_id, journal_id, notes,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            saleRecord.id,
            saleRecord.business_id,
            saleRecord.branch_id,
            saleRecord.sale_no,
            saleRecord.sale_date,
            saleRecord.product_id,
            saleRecord.batch_id,
            saleRecord.batch_no,
            saleRecord.lot_no,
            saleRecord.farmer_id,
            saleRecord.customer_name,
            saleRecord.customer_phone,
            saleRecord.customer_id_no,
            saleRecord.permit_ref_note,
            saleRecord.qty,
            saleRecord.unit_price_minor,
            saleRecord.subtotal_minor,
            saleRecord.tax_minor,
            saleRecord.total_minor,
            saleRecord.cogs_minor,
            saleRecord.payment_method,
            saleRecord.season_code,
            saleRecord.credit_id,
            saleRecord.journal_id,
            saleRecord.notes,
            saleRecord.idempotency_key,
            saleRecord.created_by,
            saleRecord.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE agrovet_batches SET remaining_qty = ?, status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(calc.new_remaining_qty, calc.next_batch_status, nowIso, businessId, branchId, batch.id),
        ];

        if (
          paymentMethod === 'seasonal_credit' &&
          farmer &&
          creditId &&
          creditNo &&
          calc.expected_harvest_date &&
          calc.due_date
        ) {
          creditRecord = {
            id: creditId,
            business_id: businessId,
            branch_id: branchId,
            credit_no: creditNo,
            farmer_id: farmer.id,
            sale_id: saleRecord.id,
            season_code: seasonCode,
            crop_name: cropName,
            issue_date: saleDate,
            expected_harvest_date: calc.expected_harvest_date,
            due_date: calc.due_date,
            principal_minor: calc.total_minor,
            paid_minor: 0,
            balance_minor: calc.total_minor,
            status: 'ACTIVE',
            last_payment_date: null,
            journal_id: journalId,
            notes,
            idempotency_key: `crd_${idempotencyKey}`,
            created_by: actorUid,
            created_at: nowIso,
            updated_at: nowIso,
          };

          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO agrovet_seasonal_credits (
                id, business_id, branch_id, credit_no, farmer_id, sale_id, season_code,
                crop_name, issue_date, expected_harvest_date, due_date, principal_minor,
                paid_minor, balance_minor, status, last_payment_date, journal_id, notes,
                idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'ACTIVE', NULL, ?, ?, ?, ?, ?, ?)`
            ).bind(
              creditRecord.id,
              creditRecord.business_id,
              creditRecord.branch_id,
              creditRecord.credit_no,
              creditRecord.farmer_id,
              creditRecord.sale_id,
              creditRecord.season_code,
              creditRecord.crop_name,
              creditRecord.issue_date,
              creditRecord.expected_harvest_date,
              creditRecord.due_date,
              creditRecord.principal_minor,
              creditRecord.balance_minor,
              creditRecord.journal_id,
              creditRecord.notes,
              creditRecord.idempotency_key,
              creditRecord.created_by,
              creditRecord.created_at,
              creditRecord.updated_at
            ),
            ctx.env.DB.prepare(
              `UPDATE agrovet_farmers
               SET outstanding_credit_minor = outstanding_credit_minor + ?,
                   expected_harvest_date = COALESCE(expected_harvest_date, ?),
                   updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(calc.total_minor, calc.expected_harvest_date, nowIso, businessId, branchId, farmer.id)
          );
        }

        const result = {
          ok: true,
          sale: saleRecord,
          seasonal_credit: creditRecord,
          batch_remaining_qty: calc.new_remaining_qty,
          batch_status: calc.next_batch_status,
          journal_id: journalId,
        };

        stmts.push(
          ...journalStatements,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_sales',
            saleRecord.id,
            result,
            nowIso
          )
        );

        await runBatches(ctx.env.DB, stmts);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_BATCH_SALE_RECORDED',
          entityType: 'agrovet_sales',
          entityId: saleRecord.id,
          actorUid,
          payload: {
            sale_no: saleRecord.sale_no,
            batch_no: batch.batch_no,
            customer_name: customerName,
            qty,
            total_minor: calc.total_minor,
            payment_method: paymentMethod,
          },
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 7. Initiate batch recall -> lock batch RECALLED + generate affected customer notification list
    router.post('/api/v2/agrovet/recalls', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);

        const batchId = cleanText(body.batch_id, 64);
        const recallReason = cleanText(body.recall_reason, 240);
        if (!batchId || !recallReason) {
          throw new GuardError(400, 'MISSING_RECALL_FIELDS', 'Batch and recall reason are required.');
        }

        const batch = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_batches WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, batchId)
          .first<AgrovetBatchRecord>();
        if (!batch) {
          throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
        }
        assertAgrovetBranchMatch(auth, batch.branch_id, branchId, 'Batch');

        const idempotencyKey = scopeAgrovetIdempotencyKey(`recall:${batch.id}`, branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const salesRes = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_sales WHERE business_id = ? AND branch_id = ? AND batch_id = ? ORDER BY sale_date DESC LIMIT 500`
        )
          .bind(businessId, branchId, batch.id)
          .all<AgrovetSaleRecord>();
        const batchSales = salesRes.results || [];

        const recallId = nextId('agrec');
        const recallNo = genCode('AGR');
        const recallDate = cleanText(body.recall_date, 16) || todayIsoDate();
        const recallSource = cleanText(body.recall_source, 80) || 'SUPPLIER_NOTICE';
        const notes = cleanText(body.notes, 240);
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();

        const uniqueCustomers = new Set(
          batchSales.map((s) => `${s.farmer_id || ''}|${s.customer_name}|${s.customer_phone || ''}`)
        );
        const affectedQty = batchSales.reduce((acc, s) => acc + Math.max(0, Number(s.qty || 0)), 0);

        const recallRecord: AgrovetRecallRecord = {
          id: recallId,
          business_id: businessId,
          branch_id: branchId,
          recall_no: recallNo,
          batch_id: batch.id,
          product_id: batch.product_id,
          batch_no: batch.batch_no,
          recall_date: recallDate,
          recall_source: recallSource,
          recall_reason: recallReason,
          affected_customers_count: uniqueCustomers.size,
          affected_qty: affectedQty,
          status: 'ACTIVE',
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const notifications: AgrovetRecallNotificationRecord[] = batchSales.map((s) => ({
          id: nextId('agrnf'),
          business_id: businessId,
          branch_id: branchId,
          recall_id: recallId,
          sale_id: s.id,
          farmer_id: s.farmer_id,
          customer_name: s.customer_name,
          customer_phone: s.customer_phone,
          qty_bought: s.qty,
          returned_qty: 0,
          refund_minor: 0,
          status: 'PENDING',
          return_journal_id: null,
          notes: `Sale ${s.sale_no} (${s.sale_date})`,
          updated_at: nowIso,
        }));

        const stmts: D1Statement[] = [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_recalls (
              id, business_id, branch_id, recall_no, batch_id, product_id, batch_no,
              recall_date, recall_source, recall_reason, affected_customers_count,
              affected_qty, status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
          ).bind(
            recallRecord.id,
            recallRecord.business_id,
            recallRecord.branch_id,
            recallRecord.recall_no,
            recallRecord.batch_id,
            recallRecord.product_id,
            recallRecord.batch_no,
            recallRecord.recall_date,
            recallRecord.recall_source,
            recallRecord.recall_reason,
            recallRecord.affected_customers_count,
            recallRecord.affected_qty,
            recallRecord.notes,
            recallRecord.idempotency_key,
            recallRecord.created_by,
            recallRecord.created_at,
            recallRecord.updated_at
          ),
          ctx.env.DB.prepare(
            `UPDATE agrovet_batches SET status = 'RECALLED', recall_id = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(recallId, nowIso, businessId, branchId, batch.id),
        ];

        for (const n of notifications) {
          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO agrovet_recall_notifications (
                id, business_id, branch_id, recall_id, sale_id, farmer_id, customer_name,
                customer_phone, qty_bought, returned_qty, refund_minor, status, return_journal_id,
                notes, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'PENDING', NULL, ?, ?)`
            ).bind(
              n.id,
              n.business_id,
              n.branch_id,
              n.recall_id,
              n.sale_id,
              n.farmer_id,
              n.customer_name,
              n.customer_phone,
              n.qty_bought,
              n.notes,
              n.updated_at
            )
          );
        }

        const result = {
          ok: true,
          recall: recallRecord,
          affected_notifications: notifications,
          batch_status: 'RECALLED' as const,
        };

        stmts.push(
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_recalls',
            recallRecord.id,
            result,
            nowIso
          )
        );

        await runBatches(ctx.env.DB, stmts);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_BATCH_RECALLED',
          entityType: 'agrovet_recalls',
          entityId: recallRecord.id,
          actorUid,
          payload: {
            recall_no: recallRecord.recall_no,
            batch_no: batch.batch_no,
            affected_customers_count: recallRecord.affected_customers_count,
            affected_qty: recallRecord.affected_qty,
          },
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 8. Update affected customer recall notification & optionally post return/refund journal
    router.post('/api/v2/agrovet/recalls/:recallId/notifications/:notifId', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const { recallId, notifId } = ctx.params;

        const [recall, notif] = await Promise.all([
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_recalls WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, recallId)
            .first<AgrovetRecallRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM agrovet_recall_notifications WHERE business_id = ? AND recall_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, recallId, notifId)
            .first<AgrovetRecallNotificationRecord>(),
        ]);

        if (!recall || !notif) {
          throw new GuardError(404, 'RECALL_NOTIF_NOT_FOUND', 'Recall or customer notification not found.');
        }
        assertAgrovetBranchMatch(auth, recall.branch_id, branchId, 'Recall');
        assertAgrovetBranchMatch(auth, notif.branch_id, branchId, 'Recall notification');

        const sale = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_sales WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, notif.sale_id)
          .first<AgrovetSaleRecord>();
        if (!sale) {
          throw new GuardError(404, 'SALE_NOT_FOUND', 'Recall sale not found.');
        }
        assertAgrovetBranchMatch(auth, sale.branch_id, branchId, 'Sale');

        const statusRaw = String(body.status || 'CONTACTED').trim().toUpperCase() as AgrovetRecallNotifStatus;
        if (!VALID_NOTIF_STATUS.has(statusRaw)) {
          throw new GuardError(400, 'INVALID_NOTIF_STATUS', 'Invalid notification status.');
        }
        const returnedQty = Math.min(
          notif.qty_bought,
          clampNonNegInt(body.returned_qty, statusRaw === 'RETURNED_REPLACED' ? notif.qty_bought : notif.returned_qty)
        );
        const refundMinor = clampNonNegInt(body.refund_minor, notif.refund_minor);
        if (statusRaw === 'RETURNED_REPLACED' && refundMinor > 0) {
          requirePermission(auth, 'ledger.post', branchId);
        }
        const idempotencyKey = scopeAgrovetIdempotencyKey(
          `recall-notification:${recall.id}:${notif.id}`,
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const refundDate = cleanText(body.refund_date, 16) || todayIsoDate();
        const refundMethod = parseSaleMethod(
          body.refund_method,
          sale?.payment_method || 'mpesa'
        );
        const notes = cleanText(body.notes, 240) ?? notif.notes;
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();

        let returnJournalId = notif.return_journal_id;
        let journalStatements: D1Statement[] = [];
        const creditAdjustStatements: D1Statement[] = [];

        if (statusRaw === 'RETURNED_REPLACED' && refundMinor > 0 && !returnJournalId) {
          let taxMinor = 0;
          if (sale && sale.total_minor > 0 && sale.tax_minor > 0) {
            taxMinor = Math.min(
              refundMinor,
              Math.round((refundMinor * sale.tax_minor) / sale.total_minor)
            );
          }
          const netMinor = refundMinor - taxMinor;
          const journalInput = buildAgrovetRecallReturnJournal({
            journal_id: makeJournalId('ag_ret'),
            business_id: businessId,
            branch_id: branchId,
            entry_date: refundDate,
            notification_id: notif.id,
            recall_no: recall.recall_no,
            batch_id: recall.batch_id,
            batch_no: recall.batch_no,
            customer_name: notif.customer_name,
            refund_net_minor: netMinor,
            refund_tax_minor: taxMinor,
            refund_total_minor: refundMinor,
            refund_method: refundMethod,
            created_by: actorUid,
          });
          if (journalInput) {
            const posted = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              journalInput,
              `jrn_${idempotencyKey}`
            );
            returnJournalId = posted.journal_id;
            journalStatements = posted.statements;
          }

          if (refundMethod === 'seasonal_credit' && sale?.credit_id) {
            const cred = await ctx.env.DB.prepare(
              `SELECT * FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
            )
              .bind(businessId, branchId, sale.credit_id)
              .first<AgrovetSeasonalCreditRecord>();
            if (cred && cred.balance_minor > 0) {
              const creditFarmer = await ctx.env.DB.prepare(
                `SELECT * FROM agrovet_farmers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
              )
                .bind(businessId, branchId, cred.farmer_id)
                .first<AgrovetFarmerRecord>();
              if (!creditFarmer) {
                throw new GuardError(404, 'FARMER_NOT_FOUND', 'Seasonal credit farmer not found.');
              }
              assertAgrovetBranchMatch(auth, creditFarmer.branch_id, branchId, 'Farmer');
              const applyCredit = Math.min(cred.balance_minor, refundMinor);
              const nextBalance = cred.balance_minor - applyCredit;
              const nextPaid = cred.paid_minor + applyCredit;
              const nextCredStatus = nextBalance <= 0 ? 'SETTLED' : cred.status;
              creditAdjustStatements.push(
                ctx.env.DB.prepare(
                  `UPDATE agrovet_seasonal_credits
                   SET paid_minor = ?, balance_minor = ?, status = ?, last_payment_date = ?, updated_at = ?
                   WHERE business_id = ? AND branch_id = ? AND id = ?`
                ).bind(nextPaid, nextBalance, nextCredStatus, refundDate, nowIso, businessId, branchId, cred.id),
                ctx.env.DB.prepare(
                  `UPDATE agrovet_farmers
                   SET outstanding_credit_minor = MAX(0, outstanding_credit_minor - ?), updated_at = ?
                   WHERE business_id = ? AND branch_id = ? AND id = ?`
                ).bind(applyCredit, nowIso, businessId, branchId, cred.farmer_id)
              );
            }
          }
        }

        const stmts: D1Statement[] = [
          ctx.env.DB.prepare(
            `UPDATE agrovet_recall_notifications
             SET status = ?, returned_qty = ?, refund_minor = ?, return_journal_id = ?, notes = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(
            statusRaw,
            returnedQty,
            refundMinor,
            returnJournalId,
            notes,
            nowIso,
            businessId,
            branchId,
            notif.id
          ),
          ...creditAdjustStatements,
          ...journalStatements,
        ];

        if (body.resolve_recall === true) {
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE agrovet_recalls SET status = 'RESOLVED', updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(nowIso, businessId, branchId, recall.id)
          );
        }

        const result = {
          ok: true,
          notification_id: notif.id,
          status: statusRaw,
          returned_qty: returnedQty,
          refund_minor: refundMinor,
          return_journal_id: returnJournalId,
        };

        stmts.push(
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_recall_notifications',
            notif.id,
            result,
            nowIso
          )
        );

        await runBatches(ctx.env.DB, stmts);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_RECALL_NOTIFICATION_UPDATED',
          entityType: 'agrovet_recall_notifications',
          entityId: notif.id,
          actorUid,
          payload: { recall_no: recall.recall_no, status: statusRaw, returned_qty: returnedQty, refund_minor: refundMinor },
        }).catch(() => undefined);

        return jsonResponse(result, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 9. Create or update farmer customer record (linked to seasonal harvest dates & credit limit)
    router.post('/api/v2/agrovet/farmers', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'sales.create', branchId);

        const fullName = cleanText(body.full_name, 100);
        if (!fullName) {
          throw new GuardError(400, 'MISSING_FARMER_NAME', 'Farmer full name is required.');
        }

        const requestedId = cleanText(body.id, 64);
        let existing: AgrovetFarmerRecord | null = null;
        if (requestedId) {
          existing = await ctx.env.DB.prepare(
            `SELECT * FROM agrovet_farmers WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, requestedId)
            .first<AgrovetFarmerRecord>();
          if (!existing) {
            throw new GuardError(404, 'FARMER_NOT_FOUND', 'Farmer record not found.');
          }
          assertAgrovetBranchMatch(auth, existing.branch_id, branchId, 'Farmer');
        }

        const idempotencyKey = scopeAgrovetIdempotencyKey(
          existing ? `farmer:${existing.id}` : 'farmer:create',
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const nowIso = new Date().toISOString();
        const farmerId = existing ? existing.id : nextId('agfrm');
        const farmerNo =
          existing?.farmer_no ||
          cleanText(body.farmer_no, 40)?.toUpperCase() ||
          genCode('FRM');
        const phone = cleanText(body.phone, 40);
        const nationalId = cleanText(body.national_id_or_ref, 48);
        const ward = cleanText(body.ward_location, 80);
        const farmSizeX100 = clampNonNegInt(body.farm_size_acres_x100, 100);
        const primaryCrops = cleanText(body.primary_crops, 120);
        const preferredSeason = parseSeason(body.preferred_season, 'LONG_RAINS_MAM');
        const expectedHarvestDate = cleanText(body.expected_harvest_date, 16);
        const creditLimitMinor = clampNonNegInt(body.credit_limit_minor, 0);
        const statusRaw = String(body.status || existing?.status || 'ACTIVE')
          .trim()
          .toUpperCase() as AgrovetFarmerStatus;
        const status: AgrovetFarmerStatus = VALID_FARMER_STATUS.has(statusRaw)
          ? statusRaw
          : 'ACTIVE';
        const notes = cleanText(body.notes, 240);

        const farmerRecord: AgrovetFarmerRecord = {
          id: farmerId,
          business_id: businessId,
          branch_id: existing?.branch_id || branchId,
          farmer_no: farmerNo,
          full_name: fullName,
          phone,
          national_id_or_ref: nationalId,
          ward_location: ward,
          farm_size_acres_x100: farmSizeX100,
          primary_crops: primaryCrops,
          preferred_season: preferredSeason,
          expected_harvest_date: expectedHarvestDate,
          credit_limit_minor: creditLimitMinor,
          outstanding_credit_minor: existing ? existing.outstanding_credit_minor : 0,
          status,
          notes,
          idempotency_key: existing ? existing.idempotency_key : idempotencyKey,
          created_by: existing ? existing.created_by : effectiveActorUid(auth),
          created_at: existing ? existing.created_at : nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, farmer: farmerRecord };

        const stmt = existing
          ? ctx.env.DB.prepare(
              `UPDATE agrovet_farmers SET
                full_name = ?, phone = ?, national_id_or_ref = ?, ward_location = ?,
                farm_size_acres_x100 = ?, primary_crops = ?, preferred_season = ?,
                expected_harvest_date = ?, credit_limit_minor = ?, status = ?, notes = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              farmerRecord.full_name,
              farmerRecord.phone,
              farmerRecord.national_id_or_ref,
              farmerRecord.ward_location,
              farmerRecord.farm_size_acres_x100,
              farmerRecord.primary_crops,
              farmerRecord.preferred_season,
              farmerRecord.expected_harvest_date,
              farmerRecord.credit_limit_minor,
              farmerRecord.status,
              farmerRecord.notes,
              farmerRecord.updated_at,
              businessId,
              branchId,
              farmerRecord.id
            )
          : ctx.env.DB.prepare(
              `INSERT INTO agrovet_farmers (
                id, business_id, branch_id, farmer_no, full_name, phone, national_id_or_ref,
                ward_location, farm_size_acres_x100, primary_crops, preferred_season,
                expected_harvest_date, credit_limit_minor, outstanding_credit_minor, status,
                notes, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
            ).bind(
              farmerRecord.id,
              farmerRecord.business_id,
              farmerRecord.branch_id,
              farmerRecord.farmer_no,
              farmerRecord.full_name,
              farmerRecord.phone,
              farmerRecord.national_id_or_ref,
              farmerRecord.ward_location,
              farmerRecord.farm_size_acres_x100,
              farmerRecord.primary_crops,
              farmerRecord.preferred_season,
              farmerRecord.expected_harvest_date,
              farmerRecord.credit_limit_minor,
              farmerRecord.status,
              farmerRecord.notes,
              farmerRecord.idempotency_key,
              farmerRecord.created_by,
              farmerRecord.created_at,
              farmerRecord.updated_at
            );

        await runBatches(ctx.env.DB, [
          stmt,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_farmers',
            farmerRecord.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: existing ? 'AGROVET_FARMER_UPDATED' : 'AGROVET_FARMER_CREATED',
          entityType: 'agrovet_farmers',
          entityId: farmerRecord.id,
          actorUid: effectiveActorUid(auth),
          payload: {
            farmer_no: farmerRecord.farmer_no,
            full_name: farmerRecord.full_name,
            expected_harvest_date: farmerRecord.expected_harvest_date,
            credit_limit_minor: farmerRecord.credit_limit_minor,
          },
        }).catch(() => undefined);

        return jsonResponse(result, existing ? 200 : 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 10. Record farmer seasonal credit repayment (Dr Cash/M-Pesa/Bank, Cr 1125)
    router.post('/api/v2/agrovet/credits/:id/repay', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'sales.create', branchId);
        requirePermission(auth, 'ledger.post', branchId);
        const creditId = ctx.params.id;

        const credit = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_seasonal_credits WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, creditId)
          .first<AgrovetSeasonalCreditRecord>();
        if (!credit) {
          throw new GuardError(404, 'CREDIT_NOT_FOUND', 'Seasonal credit record not found.');
        }
        assertAgrovetBranchMatch(auth, credit.branch_id, branchId, 'Seasonal credit');
        if (credit.balance_minor <= 0 || credit.status === 'SETTLED') {
          throw new GuardError(409, 'CREDIT_ALREADY_SETTLED', 'Seasonal credit is already settled.');
        }

        const farmer = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_farmers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, credit.farmer_id)
          .first<AgrovetFarmerRecord>();
        if (!farmer) throw new GuardError(404, 'FARMER_NOT_FOUND', 'Credit farmer not found.');
        assertAgrovetBranchMatch(auth, farmer.branch_id, branchId, 'Farmer');

        const idempotencyKey = scopeAgrovetIdempotencyKey(`credit-repay:${credit.id}`, branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        await ensureAgrovetCoaAndPolicySeeds(ctx.env.DB, businessId, branchId);

        const amountMinor = clampNonNegInt(body.amount_minor, 0);
        if (amountMinor <= 0 || amountMinor > credit.balance_minor) {
          throw new GuardError(
            400,
            'INVALID_REPAYMENT_AMOUNT',
            `Repayment must be between 1 and outstanding balance (${credit.balance_minor} minor units).`
          );
        }

        const paymentMethod = parseCashMethod(body.payment_method, 'mpesa');
        const paymentDate = cleanText(body.payment_date, 16) || todayIsoDate();
        const paymentRef = cleanText(body.payment_reference, 80);
        const notes = cleanText(body.notes, 240);

        const nextPaid = credit.paid_minor + amountMinor;
        const nextBalance = credit.balance_minor - amountMinor;
        const nextStatus = nextBalance <= 0 ? 'SETTLED' : credit.status;

        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();
        const paymentId = nextId('agpay');
        const receiptNo = genCode('AGRCP');

        const journalInput = buildAgrovetCreditRepaymentJournal({
          journal_id: makeJournalId('ag_pay'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: paymentDate,
          payment_id: paymentId,
          receipt_no: receiptNo,
          credit_no: credit.credit_no,
          farmer_name: farmer?.full_name || credit.farmer_id,
          amount_minor: amountMinor,
          payment_method: paymentMethod,
          created_by: actorUid,
        });

        let journalId: string | null = null;
        let journalStatements: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `jrn_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          journalStatements = posted.statements;
        }

        const paymentRecord: AgrovetCreditPaymentRecord = {
          id: paymentId,
          business_id: businessId,
          branch_id: branchId,
          receipt_no: receiptNo,
          credit_id: credit.id,
          farmer_id: credit.farmer_id,
          payment_date: paymentDate,
          amount_minor: amountMinor,
          payment_method: paymentMethod,
          payment_reference: paymentRef,
          journal_id: journalId,
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        const result = {
          ok: true,
          payment: paymentRecord,
          credit_balance_minor: nextBalance,
          credit_status: nextStatus,
          journal_id: journalId,
        };

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_credit_payments (
              id, business_id, branch_id, receipt_no, credit_id, farmer_id, payment_date,
              amount_minor, payment_method, payment_reference, journal_id, notes,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            paymentRecord.id,
            paymentRecord.business_id,
            paymentRecord.branch_id,
            paymentRecord.receipt_no,
            paymentRecord.credit_id,
            paymentRecord.farmer_id,
            paymentRecord.payment_date,
            paymentRecord.amount_minor,
            paymentRecord.payment_method,
            paymentRecord.payment_reference,
            paymentRecord.journal_id,
            paymentRecord.notes,
            paymentRecord.idempotency_key,
            paymentRecord.created_by,
            paymentRecord.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE agrovet_seasonal_credits
             SET paid_minor = ?, balance_minor = ?, status = ?, last_payment_date = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nextPaid, nextBalance, nextStatus, paymentDate, nowIso, businessId, branchId, credit.id),
          ctx.env.DB.prepare(
            `UPDATE agrovet_farmers
             SET outstanding_credit_minor = MAX(0, outstanding_credit_minor - ?), updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(amountMinor, nowIso, businessId, branchId, credit.farmer_id),
          ...journalStatements,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_credit_payments',
            paymentRecord.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_CREDIT_REPAID',
          entityType: 'agrovet_seasonal_credits',
          entityId: credit.id,
          actorUid,
          payload: { receipt_no: receiptNo, amount_minor: amountMinor, next_balance_minor: nextBalance },
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 11. Scan & persist HARVEST_DUE / OVERDUE seasonal credit statuses
    router.post('/api/v2/agrovet/credits/evaluate', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'reports.view', branchId);
        const asOfDate = cleanText(body.as_of_date, 16) || todayIsoDate();
        const idempotencyKey = scopeAgrovetIdempotencyKey(`credits-evaluate:${asOfDate}`, branchId, rawIdempotencyKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const creditsRes = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? AND status != 'SETTLED' LIMIT 300`
        )
          .bind(businessId, branchId)
          .all<AgrovetSeasonalCreditRecord>();

        const patches = evaluateSeasonalCredits(creditsRes.results || [], asOfDate);
        const nowIso = new Date().toISOString();

        const stmts: D1Statement[] = patches.map((p) =>
          ctx.env.DB.prepare(
            `UPDATE agrovet_seasonal_credits SET status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(p.status, nowIso, businessId, branchId, p.credit_id)
        );

        const result = {
          ok: true,
          as_of_date: asOfDate,
          updated_count: patches.length,
          patches,
        };
        stmts.push(
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_seasonal_credits',
            asOfDate,
            result,
            nowIso
          )
        );
        await runBatches(ctx.env.DB, stmts);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_HARVEST_CREDITS_EVALUATED',
          entityType: 'agrovet_seasonal_credits',
          entityId: asOfDate,
          actorUid: effectiveActorUid(auth),
          payload: { updated_count: patches.length, as_of_date: asOfDate },
        }).catch(() => undefined);

        return jsonResponse(result, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 12. Save seasonal planting-cycle demand plan
    router.post('/api/v2/agrovet/planting-plans', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);

        const productId = cleanText(body.product_id, 64);
        const cropName = cleanText(body.crop_name, 80);
        if (!productId || !cropName) {
          throw new GuardError(400, 'MISSING_PLAN_FIELDS', 'Product and crop name are required.');
        }

        const prod = await ctx.env.DB.prepare(
          `SELECT * FROM agrovet_products WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, productId)
          .first<AgrovetProductRecord>();
        if (!prod) {
          throw new GuardError(404, 'PRODUCT_NOT_FOUND', 'Selected agricultural product not found.');
        }
        assertAgrovetBranchMatch(auth, prod.branch_id, branchId, 'Agricultural product');

        const seasonWindow = parseSeason(body.season_window, 'LONG_RAINS_MAM');
        const seasonCode = cleanText(body.season_code, 32) || `${seasonWindow}_${todayIsoDate().slice(0, 4)}`;
        const idempotencyKey = scopeAgrovetIdempotencyKey(
          `planting-plan:${prod.id}:${seasonCode}`,
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);
        const targetAcresX100 = clampNonNegInt(body.target_acres_x100, 0);
        const plannedQty = clampNonNegInt(body.planned_qty, 0);
        const notes = cleanText(body.notes, 240);
        const nowIso = new Date().toISOString();
        const planId = nextId('agpln');
        const actorUid = effectiveActorUid(auth);

        const record: AgrovetPlantingPlanRecord = {
          id: planId,
          business_id: businessId,
          branch_id: branchId,
          season_code: seasonCode,
          season_window: seasonWindow,
          crop_name: cropName,
          target_acres_x100: targetAcresX100,
          product_id: productId,
          planned_qty: plannedQty,
          notes,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, planting_plan: record };

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO agrovet_planting_plans (
              id, business_id, branch_id, season_code, season_window, crop_name,
              target_acres_x100, product_id, planned_qty, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            record.id,
            record.business_id,
            record.branch_id,
            record.season_code,
            record.season_window,
            record.crop_name,
            record.target_acres_x100,
            record.product_id,
            record.planned_qty,
            record.notes,
            record.idempotency_key,
            record.created_by,
            record.created_at,
            record.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_planting_plans',
            record.id,
            result,
            nowIso
          ),
        ]);

        return jsonResponse(result, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 13. Upsert effective-dated Agrovet policy rule
    router.post('/api/v2/agrovet/policies', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const rawIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'branches.manage', branchId);

        const ruleKey = String(body.rule_key || '').trim().toUpperCase() as AgrovetPolicyRuleKey;
        if (!VALID_POLICY_KEYS.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_POLICY_KEY', 'Invalid Agrovet policy rule_key.');
        }

        const valueInt = clampNonNegInt(body.value_int, 0);
        const textValue = cleanText(body.text_value, 64);
        const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
        const effectiveTo = cleanText(body.effective_to, 16);
        const verificationStatus: AgrovetVerificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const active = body.active === false || body.active === 0 ? 0 : 1;
        const notes = cleanText(body.notes, 240);
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);

        const requestedId = cleanText(body.id, 64);
        const existingRaw = requestedId
          ? await ctx.env.DB.prepare(
              `SELECT id, business_id, branch_id, created_at FROM agrovet_policy_rules WHERE id = ? LIMIT 1`
            )
              .bind(requestedId)
              .first<{ id: string; business_id: string; branch_id: string; created_at: string }>()
          : null;
        if (existingRaw && existingRaw.business_id !== businessId) {
          throw new GuardError(404, 'POLICY_NOT_FOUND', 'Agrovet policy rule not found.');
        }
        if (existingRaw) {
          assertAgrovetBranchMatch(auth, existingRaw.branch_id, branchId, 'Agrovet policy');
        }
        const existing = existingRaw;
        const idempotencyKey = scopeAgrovetIdempotencyKey(
          `policy:${ruleKey}:${effectiveFrom}:${requestedId || 'new'}`,
          branchId,
          rawIdempotencyKey
        );
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);
        const policyId = requestedId || nextId('agpol');

        const record: AgrovetPolicyRuleRecord = {
          id: existing ? existing.id : policyId,
          business_id: businessId,
          branch_id: existing?.branch_id || branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          text_value: textValue,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          active,
          notes,
          updated_by: actorUid,
          created_at: existing ? existing.created_at : nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, policy: record };

        const stmt = existing
          ? ctx.env.DB.prepare(
              `UPDATE agrovet_policy_rules
               SET rule_key = ?, value_int = ?, text_value = ?, effective_from = ?,
                   effective_to = ?, verification_status = ?, active = ?, notes = ?, updated_by = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              record.rule_key,
              record.value_int,
              record.text_value,
              record.effective_from,
              record.effective_to,
              record.verification_status,
              record.active,
              record.notes,
              record.updated_by,
              record.updated_at,
              businessId,
              branchId,
              record.id
            )
          : ctx.env.DB.prepare(
              `INSERT INTO agrovet_policy_rules (
                id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
                effective_to, verification_status, active, notes, updated_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              record.id,
              record.business_id,
              record.branch_id,
              record.rule_key,
              record.value_int,
              record.text_value,
              record.effective_from,
              record.effective_to,
              record.verification_status,
              record.active,
              record.notes,
              record.updated_by,
              record.created_at,
              record.updated_at
            );

        await runBatches(ctx.env.DB, [
          stmt,
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'agrovet_policy_rules',
            record.id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'AGROVET_POLICY_SAVED',
          entityType: 'agrovet_policy_rules',
          entityId: record.id,
          actorUid,
          payload: {
            rule_key: record.rule_key,
            value_int: record.value_int,
            verification_status: record.verification_status,
          },
        }).catch(() => undefined);

        return jsonResponse(result, existing ? 200 : 201);
      } catch (err) {
        handleDomainError(err);
      }
    });
  },
};
