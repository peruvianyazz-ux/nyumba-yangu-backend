import {
  allocateFefoBatches,
  buildRentalJournalEntry,
  calculateRentalQuoteMinor,
  computeExpiryDateFromShelfLife,
  generateVariantMatrix,
  kesToMinorInt,
  MAX_VARIANTS_PER_SKU,
  resolveEffectiveItemModelPolicy,
  resolvePackagingHierarchy,
  validateImeiLuhn,
  type BatchStatus,
  type ItemBatchLotRecord,
  type ItemModelPolicyRecord,
  type ItemModelProfile,
  type ItemRentalContractRecord,
  type ItemSerialUnitRecord,
  type ItemUnitConversion,
  type ItemVariantRecord,
  type PickingPolicy,
  type RentalRateUnit,
  type StockDimension,
} from '../../../src/shared/inventory/itemModel.ts';
import type { PostingLineInput } from '../../../src/shared/accounting/posting.ts';
import type { Env } from '../../index.ts';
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
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_DIMENSIONS = new Set<StockDimension>(['UNIT', 'WEIGHT', 'LENGTH', 'AREA', 'VOLUME']);
const VALID_PICKING_POLICIES = new Set<PickingPolicy>(['NONE', 'FIFO', 'FEFO']);
const VALID_RENTAL_RATE_UNITS = new Set<RentalRateUnit>(['hour', 'day', 'week', 'month']);
const VALID_BATCH_STATUS = new Set<BatchStatus>(['ACTIVE', 'QUARANTINED', 'EXPIRED', 'EXHAUSTED']);

function cleanInt(val: unknown, fallback = 0): number {
  const n = Number(val ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

function cleanNum(val: unknown, fallback = 0): number {
  const n = Number(val ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return n;
}

function cleanIsoDate(val: unknown, fallback?: string): string | null {
  if (typeof val !== 'string') return fallback ?? null;
  const trimmed = val.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : (fallback ?? null);
}

/**
 * Older businesses may still hold SKU records only in vendor-state JSON.
 * Preserve that supported path, but never accept a normalized SKU owned by
 * another business when the identifier is not present in this business.
 */
async function assertSkuBelongsToBusinessOrLegacy(
  db: Env['DB'],
  businessId: string,
  skuId: string
): Promise<void> {
  const owned = await db.prepare(
    'SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1'
  ).bind(businessId, skuId).first<{ id: string }>();
  if (owned) return;
  const foreign = await db.prepare(
    'SELECT id FROM vendor_skus WHERE id = ? AND business_id <> ? LIMIT 1'
  ).bind(skuId, businessId).first<{ id: string }>();
  if (foreign) {
    throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
  }
}

function mapProfileRow(row: Record<string, unknown>): ItemModelProfile {
  return {
    business_id: String(row.business_id),
    sku_id: String(row.sku_id),
    stock_dimension: (VALID_DIMENSIONS.has(row.stock_dimension as StockDimension)
      ? row.stock_dimension
      : 'UNIT') as StockDimension,
    base_unit: String(row.base_unit || 'piece'),
    allow_fractional_qty: Number(row.allow_fractional_qty || 0) === 1,
    shelf_life_days:
      row.shelf_life_days !== null && row.shelf_life_days !== undefined
        ? Number(row.shelf_life_days)
        : null,
    min_sell_remaining_days: Number(row.min_sell_remaining_days || 0),
    picking_policy: (VALID_PICKING_POLICIES.has(row.picking_policy as PickingPolicy)
      ? row.picking_policy
      : 'NONE') as PickingPolicy,
    track_variants: Number(row.track_variants || 0) === 1,
    track_serials: Number(row.track_serials || 0) === 1,
    track_batches: Number(row.track_batches || 0) === 1,
    is_rental_asset: Number(row.is_rental_asset || 0) === 1,
    rental_rate_unit: (VALID_RENTAL_RATE_UNITS.has(row.rental_rate_unit as RentalRateUnit)
      ? row.rental_rate_unit
      : 'day') as RentalRateUnit,
    rental_rate_minor: Number(row.rental_rate_minor || 0),
    rental_deposit_minor: Number(row.rental_deposit_minor || 0),
    packaging_json: row.packaging_json ? String(row.packaging_json) : null,
    notes: row.notes ? String(row.notes) : null,
    verification_status:
      row.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapConversionRow(row: Record<string, unknown>): ItemUnitConversion {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    sku_id: String(row.sku_id),
    unit_code: String(row.unit_code),
    unit_label: String(row.unit_label || row.unit_code),
    parent_unit_code: row.parent_unit_code ? String(row.parent_unit_code) : null,
    units_per_parent: Number(row.units_per_parent || 1),
    to_base_factor: Number(row.to_base_factor || 1),
    hierarchy_level: Number(row.hierarchy_level || 0),
    barcode: row.barcode ? String(row.barcode) : null,
    sell_price_minor:
      row.sell_price_minor !== null && row.sell_price_minor !== undefined
        ? Number(row.sell_price_minor)
        : null,
    cost_price_minor:
      row.cost_price_minor !== null && row.cost_price_minor !== undefined
        ? Number(row.cost_price_minor)
        : null,
    is_default_pos: Number(row.is_default_pos || 0) === 1,
    is_purchase_default: Number(row.is_purchase_default || 0) === 1,
    active: Number(row.active ?? 1) === 1,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapVariantRow(row: Record<string, unknown>): ItemVariantRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    sku_id: String(row.sku_id),
    variant_code: String(row.variant_code),
    barcode: row.barcode ? String(row.barcode) : null,
    size: row.size ? String(row.size) : null,
    colour: row.colour ? String(row.colour) : null,
    style: row.style ? String(row.style) : null,
    season: row.season ? String(row.season) : null,
    price_override_minor:
      row.price_override_minor !== null && row.price_override_minor !== undefined
        ? Number(row.price_override_minor)
        : null,
    cost_override_minor:
      row.cost_override_minor !== null && row.cost_override_minor !== undefined
        ? Number(row.cost_override_minor)
        : null,
    stock_qty: Number(row.stock_qty || 0),
    reorder_level: Number(row.reorder_level || 0),
    active: Number(row.active ?? 1) === 1,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapBatchRow(row: Record<string, unknown>): ItemBatchLotRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    warehouse_id: String(row.warehouse_id || 'main'),
    sku_id: String(row.sku_id),
    variant_id: row.variant_id ? String(row.variant_id) : null,
    batch_no: String(row.batch_no),
    lot_code: row.lot_code ? String(row.lot_code) : null,
    mfg_date: row.mfg_date ? String(row.mfg_date) : null,
    expiry_date: row.expiry_date ? String(row.expiry_date) : null,
    shelf_life_days:
      row.shelf_life_days !== null && row.shelf_life_days !== undefined
        ? Number(row.shelf_life_days)
        : null,
    received_date: String(row.received_date || todayIsoDate()),
    qty_on_hand: Number(row.qty_on_hand || 0),
    qty_reserved: Number(row.qty_reserved || 0),
    unit_cost_minor: Number(row.unit_cost_minor || 0),
    status: (VALID_BATCH_STATUS.has(row.status as BatchStatus) ? row.status : 'ACTIVE') as BatchStatus,
    notes: row.notes ? String(row.notes) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapSerialRow(row: Record<string, unknown>): ItemSerialUnitRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    warehouse_id: String(row.warehouse_id || 'main'),
    sku_id: String(row.sku_id),
    variant_id: row.variant_id ? String(row.variant_id) : null,
    batch_id: row.batch_id ? String(row.batch_id) : null,
    serial_no: String(row.serial_no),
    imei_1: row.imei_1 ? String(row.imei_1) : null,
    imei_2: row.imei_2 ? String(row.imei_2) : null,
    asset_tag: row.asset_tag ? String(row.asset_tag) : null,
    condition_grade: row.condition_grade ? String(row.condition_grade) : null,
    warranty_months:
      row.warranty_months !== null && row.warranty_months !== undefined
        ? Number(row.warranty_months)
        : null,
    status: String(row.status || 'IN_STOCK') as ItemSerialUnitRecord['status'],
    sale_id: row.sale_id ? String(row.sale_id) : null,
    rental_contract_id: row.rental_contract_id ? String(row.rental_contract_id) : null,
    notes: row.notes ? String(row.notes) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

async function ensureItemModelPolicies(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  verticalId: string
): Promise<ItemModelPolicyRecord[]> {
  const selectSql = `SELECT id, business_id, branch_id, vertical_id, policy_code, policy_value_text,
                            policy_value_int, effective_from, effective_to, verification_status,
                            notes, created_by, created_at, updated_at
                     FROM item_model_policies
                     WHERE business_id = ?
                     ORDER BY effective_from DESC
                     LIMIT 60`;
  const existing = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<ItemModelPolicyRecord>()
    .catch(() => ({ results: [] as ItemModelPolicyRecord[] }));
  if ((existing.results || []).length > 0) {
    return existing.results || [];
  }

  const nowIso = new Date().toISOString();
  const seedRows: Array<[string, string, string, number, string]> = [
    [
      `imp_fefo_${businessId}`,
      'FEFO_MIN_REMAINING_DAYS',
      '0',
      0,
      'Minimum days before expiry required to sell perishable/FEFO stock (NEEDS_VERIFICATION per regulator/vertical).',
    ],
    [
      `imp_alert_${businessId}`,
      'NEAR_EXPIRY_ALERT_DAYS',
      '14',
      14,
      'Days before expiry to flag NEAR_EXPIRY alerts on counter & warehouse stock (NEEDS_VERIFICATION).',
    ],
    [
      `imp_late_${businessId}`,
      'RENTAL_LATE_FEE_BPS',
      '1000',
      1000,
      'Default overdue rental surcharge in bps per overdue period (1000 = 10%; NEEDS_VERIFICATION).',
    ],
  ];

  await runBatches(
    db,
    seedRows.map(([id, code, textVal, intVal, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO item_model_policies (
            id, business_id, branch_id, vertical_id, policy_code, policy_value_text,
            policy_value_int, effective_from, effective_to, verification_status, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', ?, ?, ?)`
        )
        .bind(id, businessId, branchId || 'main', verticalId || '*', code, textVal, intVal, notes, nowIso, nowIso)
    )
  ).catch(() => undefined);

  const after = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<ItemModelPolicyRecord>()
    .catch(() => ({ results: [] as ItemModelPolicyRecord[] }));
  return after.results || [];
}

function rentalCashAccountCode(paymentMethod: string): string {
  const m = (paymentMethod || '').toLowerCase();
  if (m === 'mpesa' || m === 'mobile' || m === 'wallet_qr') return '1020';
  if (m === 'bank' || m === 'bank_transfer' || m === 'card') return '1030';
  return '1010';
}

export const itemModelModule: WorkerModule = {
  name: 'itemModel',
  register(router) {
    // 1) Bounded catalog fetch for POS & Item Configurator
    router.get('/api/v2/item-model/catalog', async ({ request, env, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
        const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
        requirePermission(ctx, 'sales.read', branchId);

        const skuId = cleanText(url.searchParams.get('sku_id'), 80);
        const verticalId = cleanText(url.searchParams.get('vertical_id'), 64) || '*';

        const policies = await ensureItemModelPolicies(env.DB, businessId, branchId, verticalId);

        const [profilesRes, conversionsRes, variantsRes, batchesRes, serialsRes, rentalsRes] =
          await Promise.all([
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_model_profiles WHERE business_id = ? AND sku_id = ? LIMIT 1`
                )
                  .bind(businessId, skuId)
                  .all<Record<string, unknown>>()
              : env.DB.prepare(
                  `SELECT * FROM item_model_profiles WHERE business_id = ? ORDER BY updated_at DESC LIMIT 300`
                )
                  .bind(businessId)
                  .all<Record<string, unknown>>(),
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_unit_conversions WHERE business_id = ? AND sku_id = ? ORDER BY hierarchy_level ASC, to_base_factor ASC LIMIT 40`
                )
                  .bind(businessId, skuId)
                  .all<Record<string, unknown>>()
              : env.DB.prepare(
                  `SELECT * FROM item_unit_conversions WHERE business_id = ? AND active = 1 ORDER BY sku_id ASC, hierarchy_level ASC LIMIT 400`
                )
                  .bind(businessId)
                  .all<Record<string, unknown>>(),
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? ORDER BY variant_code ASC LIMIT 200`
                )
                  .bind(businessId, branchId, skuId)
                  .all<Record<string, unknown>>()
              : env.DB.prepare(
                  `SELECT * FROM item_variants WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY sku_id ASC, variant_code ASC LIMIT 400`
                )
                  .bind(businessId, branchId)
                  .all<Record<string, unknown>>(),
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_batches WHERE business_id = ? AND branch_id = ? AND sku_id = ? ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_date ASC LIMIT 80`
                )
                  .bind(businessId, branchId, skuId)
                  .all<Record<string, unknown>>()
              : env.DB.prepare(
                  `SELECT * FROM item_batches WHERE business_id = ? AND branch_id = ? AND status IN ('ACTIVE','QUARANTINED') ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC LIMIT 300`
                )
                  .bind(businessId, branchId)
                  .all<Record<string, unknown>>(),
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_serial_units WHERE business_id = ? AND branch_id = ? AND sku_id = ? ORDER BY created_at DESC LIMIT 120`
                )
                  .bind(businessId, branchId, skuId)
                  .all<Record<string, unknown>>()
              : env.DB.prepare(
                  `SELECT * FROM item_serial_units WHERE business_id = ? AND branch_id = ? AND status IN ('IN_STOCK','RENTED_OUT','RESERVED') ORDER BY created_at DESC LIMIT 300`
                )
                  .bind(businessId, branchId)
                  .all<Record<string, unknown>>(),
            skuId
              ? env.DB.prepare(
                  `SELECT * FROM item_rental_contracts WHERE business_id = ? AND branch_id = ? AND sku_id = ? ORDER BY created_at DESC LIMIT 40`
                )
                  .bind(businessId, branchId, skuId)
                  .all<ItemRentalContractRecord>()
              : env.DB.prepare(
                  `SELECT * FROM item_rental_contracts WHERE business_id = ? AND branch_id = ? AND status IN ('ACTIVE','OVERDUE') ORDER BY due_at ASC LIMIT 100`
                )
                  .bind(businessId, branchId)
                  .all<ItemRentalContractRecord>(),
          ]);

        return jsonResponse({
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          profiles: (profilesRes.results || []).map(mapProfileRow),
          conversions: (conversionsRes.results || []).map(mapConversionRow),
          variants: (variantsRes.results || []).map(mapVariantRow),
          batches: (batchesRes.results || []).map(mapBatchRow),
          serials: (serialsRes.results || []).map(mapSerialRow),
          rentals: rentalsRes.results || [],
          policies,
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 2) Save / update per-SKU item model profile (dimension, shelf life, picking policy, rental terms)
    router.post('/api/v2/item-model/profile', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        resolveConsolidatedOrBranchScope(ctx, '__consolidated__');
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);

        const stockDimension = VALID_DIMENSIONS.has(body.stock_dimension as StockDimension)
          ? (body.stock_dimension as StockDimension)
          : 'UNIT';
        const baseUnit = cleanText(body.base_unit, 32) || 'piece';
        const allowFractional = body.allow_fractional_qty ? 1 : 0;
        const shelfLifeDays =
          body.shelf_life_days !== null && body.shelf_life_days !== undefined && body.shelf_life_days !== ''
            ? Math.max(1, cleanInt(body.shelf_life_days, 1))
            : null;
        const minSellRemaining = Math.max(0, cleanInt(body.min_sell_remaining_days, 0));
        const pickingPolicy = VALID_PICKING_POLICIES.has(body.picking_policy as PickingPolicy)
          ? (body.picking_policy as PickingPolicy)
          : 'NONE';
        const trackVariants = body.track_variants ? 1 : 0;
        const trackSerials = body.track_serials ? 1 : 0;
        const trackBatches = body.track_batches ? 1 : 0;
        const isRentalAsset = body.is_rental_asset ? 1 : 0;
        const rentalRateUnit = VALID_RENTAL_RATE_UNITS.has(body.rental_rate_unit as RentalRateUnit)
          ? (body.rental_rate_unit as RentalRateUnit)
          : 'day';
        const rentalRateMinor =
          body.rental_rate_minor !== undefined
            ? Math.max(0, cleanInt(body.rental_rate_minor, 0))
            : kesToMinorInt(cleanNum(body.rental_rate_kes, 0));
        const rentalDepositMinor =
          body.rental_deposit_minor !== undefined
            ? Math.max(0, cleanInt(body.rental_deposit_minor, 0))
            : kesToMinorInt(cleanNum(body.rental_deposit_kes, 0));
        const packagingJson = cleanText(body.packaging_json, 2000);
        const notes = cleanText(body.notes, 300);
        const verificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const nowIso = new Date().toISOString();

        const statements: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO item_model_profiles (
              business_id, sku_id, stock_dimension, base_unit, allow_fractional_qty,
              shelf_life_days, min_sell_remaining_days, picking_policy,
              track_variants, track_serials, track_batches,
              is_rental_asset, rental_rate_unit, rental_rate_minor, rental_deposit_minor,
              packaging_json, notes, verification_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, sku_id) DO UPDATE SET
              stock_dimension = excluded.stock_dimension,
              base_unit = excluded.base_unit,
              allow_fractional_qty = excluded.allow_fractional_qty,
              shelf_life_days = excluded.shelf_life_days,
              min_sell_remaining_days = excluded.min_sell_remaining_days,
              picking_policy = excluded.picking_policy,
              track_variants = excluded.track_variants,
              track_serials = excluded.track_serials,
              track_batches = excluded.track_batches,
              is_rental_asset = excluded.is_rental_asset,
              rental_rate_unit = excluded.rental_rate_unit,
              rental_rate_minor = excluded.rental_rate_minor,
              rental_deposit_minor = excluded.rental_deposit_minor,
              packaging_json = excluded.packaging_json,
              notes = excluded.notes,
              verification_status = excluded.verification_status,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            skuId,
            stockDimension,
            baseUnit,
            allowFractional,
            shelfLifeDays,
            minSellRemaining,
            pickingPolicy,
            trackVariants,
            trackSerials,
            trackBatches,
            isRentalAsset,
            rentalRateUnit,
            rentalRateMinor,
            rentalDepositMinor,
            packagingJson,
            notes,
            verificationStatus,
            nowIso,
            nowIso
          ),
        ];

        // Optional effective-dated policy upsert in same batch
        if (body.policy && typeof body.policy === 'object') {
          const p = body.policy as Record<string, unknown>;
          const policyCode = cleanText(p.policy_code, 64);
          if (policyCode) {
            const pId = cleanText(p.id, 80) || nextId('imp');
            const vId = cleanText(p.vertical_id, 64) || '*';
            const effFrom = cleanIsoDate(p.effective_from, todayIsoDate())!;
            const effTo = cleanIsoDate(p.effective_to);
            const pVerif = p.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
            statements.push(
              env.DB.prepare(
                `INSERT INTO item_model_policies (
                  id, business_id, branch_id, vertical_id, policy_code,
                  policy_value_text, policy_value_int, effective_from, effective_to,
                  verification_status, notes, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  policy_value_text = excluded.policy_value_text,
                  policy_value_int = excluded.policy_value_int,
                  effective_from = excluded.effective_from,
                  effective_to = excluded.effective_to,
                  verification_status = excluded.verification_status,
                  notes = excluded.notes,
                  updated_at = excluded.updated_at
                WHERE item_model_policies.business_id = excluded.business_id
                  AND item_model_policies.branch_id = excluded.branch_id`
              ).bind(
                pId,
                businessId,
                branchId,
                vId,
                policyCode,
                cleanText(p.policy_value_text, 120),
                p.policy_value_int !== undefined && p.policy_value_int !== null
                  ? cleanInt(p.policy_value_int, 0)
                  : null,
                effFrom,
                effTo,
                pVerif,
                cleanText(p.notes, 240),
                effectiveActorUid(ctx),
                nowIso,
                nowIso
              )
            );
          }
        }

        const profile: ItemModelProfile = {
          business_id: businessId,
          sku_id: skuId,
          stock_dimension: stockDimension,
          base_unit: baseUnit,
          allow_fractional_qty: allowFractional === 1,
          shelf_life_days: shelfLifeDays,
          min_sell_remaining_days: minSellRemaining,
          picking_policy: pickingPolicy,
          track_variants: trackVariants === 1,
          track_serials: trackSerials === 1,
          track_batches: trackBatches === 1,
          is_rental_asset: isRentalAsset === 1,
          rental_rate_unit: rentalRateUnit,
          rental_rate_minor: rentalRateMinor,
          rental_deposit_minor: rentalDepositMinor,
          packaging_json: packagingJson,
          notes,
          verification_status: verificationStatus,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const responseBody = { ok: true, profile };
        statements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'item_model_profiles',
            skuId,
            responseBody,
            nowIso
          )
        );
        await runBatches(env.DB, statements);
        return jsonResponse(responseBody);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 3) Save unit conversion table + packaging hierarchy for a SKU
    router.post('/api/v2/item-model/conversions', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        resolveConsolidatedOrBranchScope(ctx, '__consolidated__');
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);

        const baseUnit = cleanText(body.base_unit, 32) || 'piece';
        const rawConversions = Array.isArray(body.conversions)
          ? (body.conversions as Array<Record<string, unknown>>).slice(0, 30)
          : [];

        let hierarchyNodes;
        try {
          hierarchyNodes = resolvePackagingHierarchy(
            baseUnit,
            rawConversions.map((c) => ({
              unit_code: String(c.unit_code || '').trim(),
              unit_label: String(c.unit_label || c.unit_code || '').trim(),
              parent_unit_code: c.parent_unit_code ? String(c.parent_unit_code).trim() : null,
              units_per_parent: cleanNum(c.units_per_parent, 1),
              to_base_factor: cleanNum(c.to_base_factor, 1),
              barcode: c.barcode ? String(c.barcode).trim() : null,
              sell_price_minor:
                c.sell_price_minor !== undefined && c.sell_price_minor !== null
                  ? Math.max(0, cleanInt(c.sell_price_minor, 0))
                  : c.sell_price_kes !== undefined && c.sell_price_kes !== null && c.sell_price_kes !== ''
                    ? kesToMinorInt(cleanNum(c.sell_price_kes, 0))
                    : null,
              cost_price_minor:
                c.cost_price_minor !== undefined && c.cost_price_minor !== null
                  ? Math.max(0, cleanInt(c.cost_price_minor, 0))
                  : c.cost_price_kes !== undefined && c.cost_price_kes !== null && c.cost_price_kes !== ''
                    ? kesToMinorInt(cleanNum(c.cost_price_kes, 0))
                    : null,
              is_default_pos: Boolean(c.is_default_pos),
              is_purchase_default: Boolean(c.is_purchase_default),
              active: c.active !== false,
            }))
          );
        } catch (convErr) {
          throw new GuardError(
            400,
            'INVALID_PACKAGING_HIERARCHY',
            convErr instanceof Error ? convErr.message : 'Invalid unit packaging hierarchy.'
          );
        }

        const nowIso = new Date().toISOString();
        const rawByCode = new Map(
          rawConversions.map((c) => [String(c.unit_code || '').trim().toLowerCase(), c])
        );

        const statements: D1Statement[] = [
          env.DB.prepare(
            `DELETE FROM item_unit_conversions WHERE business_id = ? AND sku_id = ?`
          ).bind(businessId, skuId),
        ];

        const savedRows: ItemUnitConversion[] = [];
        for (const node of hierarchyNodes) {
          const orig = rawByCode.get(node.unit_code.toLowerCase());
          const id = cleanText(orig?.id, 80) || nextId('conv');
          const isPurchaseDefault = Boolean(orig?.is_purchase_default);
          statements.push(
            env.DB.prepare(
              `INSERT INTO item_unit_conversions (
                id, business_id, sku_id, unit_code, unit_label, parent_unit_code,
                units_per_parent, to_base_factor, hierarchy_level, barcode,
                sell_price_minor, cost_price_minor, is_default_pos, is_purchase_default,
                active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
            ).bind(
              id,
              businessId,
              skuId,
              node.unit_code,
              node.unit_label,
              node.parent_unit_code,
              node.units_per_parent,
              node.to_base_factor,
              node.hierarchy_level,
              node.barcode,
              node.sell_price_minor,
              node.cost_price_minor,
              node.is_default_pos ? 1 : 0,
              isPurchaseDefault ? 1 : 0,
              nowIso,
              nowIso
            )
          );
          savedRows.push({
            id,
            business_id: businessId,
            sku_id: skuId,
            unit_code: node.unit_code,
            unit_label: node.unit_label,
            parent_unit_code: node.parent_unit_code,
            units_per_parent: node.units_per_parent,
            to_base_factor: node.to_base_factor,
            hierarchy_level: node.hierarchy_level,
            barcode: node.barcode,
            sell_price_minor: node.sell_price_minor,
            cost_price_minor: node.cost_price_minor,
            is_default_pos: node.is_default_pos,
            is_purchase_default: isPurchaseDefault,
            active: true,
            created_at: nowIso,
            updated_at: nowIso,
          });
        }

        // Persist compact packaging summary on profile if profile exists
        statements.push(
          env.DB.prepare(
            `UPDATE item_model_profiles
             SET base_unit = ?, packaging_json = ?, updated_at = ?
             WHERE business_id = ? AND sku_id = ?`
          ).bind(baseUnit, JSON.stringify(hierarchyNodes), nowIso, businessId, skuId)
        );

        const responseBody = { ok: true, sku_id: skuId, conversions: savedRows };
        statements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'item_unit_conversions',
            skuId,
            responseBody,
            nowIso
          )
        );
        await runBatches(env.DB, statements);
        return jsonResponse(responseBody);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 4) Save or generate variant matrix for a SKU
    router.post('/api/v2/item-model/variants', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse(replay);

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);

        const skuCode = cleanText(body.sku_code, 40) || skuId.slice(0, 12);
        const replaceAll = body.replace_all === true;
        const nowIso = new Date().toISOString();

        let variantsToSave: ItemVariantRecord[] = [];
        if (body.matrix && typeof body.matrix === 'object') {
          const m = body.matrix as Record<string, unknown>;
          const existingRes = await env.DB.prepare(
            `SELECT * FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? LIMIT 200`
          )
            .bind(businessId, branchId, skuId)
            .all<Record<string, unknown>>();
          const existing = (existingRes.results || []).map(mapVariantRow);
          variantsToSave = generateVariantMatrix({
            business_id: businessId,
            branch_id: branchId,
            sku_id: skuId,
            sku_code: skuCode,
            input: {
              sizes: Array.isArray(m.sizes) ? m.sizes.map(String) : [],
              colours: Array.isArray(m.colours) ? m.colours.map(String) : [],
              styles: Array.isArray(m.styles) ? m.styles.map(String) : [],
              seasons: Array.isArray(m.seasons) ? m.seasons.map(String) : [],
              default_price_override_minor:
                m.default_price_override_minor !== undefined && m.default_price_override_minor !== null
                  ? cleanInt(m.default_price_override_minor, 0)
                  : null,
              default_cost_override_minor:
                m.default_cost_override_minor !== undefined && m.default_cost_override_minor !== null
                  ? cleanInt(m.default_cost_override_minor, 0)
                  : null,
              default_stock_qty: cleanNum(m.default_stock_qty, 0),
              default_reorder_level: cleanNum(m.default_reorder_level, 0),
            },
            existing,
          });
        } else if (Array.isArray(body.variants)) {
          const rawList = (body.variants as Array<Record<string, unknown>>).slice(
            0,
            MAX_VARIANTS_PER_SKU
          );
          variantsToSave = rawList.map((v, idx) => {
            const vCode =
              cleanText(v.variant_code, 48) ||
              `${skuCode}-V${idx + 1}`.toUpperCase().slice(0, 48);
            const priceMinor =
              v.price_override_minor !== undefined && v.price_override_minor !== null
                ? Math.max(0, cleanInt(v.price_override_minor, 0))
                : v.price_override_kes !== undefined && v.price_override_kes !== null && v.price_override_kes !== ''
                  ? kesToMinorInt(cleanNum(v.price_override_kes, 0))
                  : null;
            const costMinor =
              v.cost_override_minor !== undefined && v.cost_override_minor !== null
                ? Math.max(0, cleanInt(v.cost_override_minor, 0))
                : v.cost_override_kes !== undefined && v.cost_override_kes !== null && v.cost_override_kes !== ''
                  ? kesToMinorInt(cleanNum(v.cost_override_kes, 0))
                  : null;
            return {
              id: cleanText(v.id, 80) || nextId('var'),
              business_id: businessId,
              branch_id: branchId,
              sku_id: skuId,
              variant_code: vCode,
              barcode: cleanText(v.barcode, 64),
              size: cleanText(v.size, 40),
              colour: cleanText(v.colour, 40),
              style: cleanText(v.style, 40),
              season: cleanText(v.season, 40),
              price_override_minor: priceMinor,
              cost_override_minor: costMinor,
              stock_qty: Math.max(0, cleanNum(v.stock_qty, 0)),
              reorder_level: Math.max(0, cleanNum(v.reorder_level, 0)),
              active: v.active !== false,
            };
          });
        } else {
          throw new GuardError(400, 'INVALID_VARIANTS', 'Provide variants array or matrix definition.');
        }

        const statements: D1Statement[] = [];
        if (replaceAll) {
          statements.push(
            env.DB.prepare(
              `DELETE FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ?`
            ).bind(businessId, branchId, skuId)
          );
        }

        for (const v of variantsToSave) {
          statements.push(
            env.DB.prepare(
              `INSERT INTO item_variants (
                id, business_id, branch_id, sku_id, variant_code, barcode,
                size, colour, style, season, price_override_minor, cost_override_minor,
                stock_qty, reorder_level, active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, branch_id, sku_id, variant_code) DO UPDATE SET
                barcode = excluded.barcode,
                size = excluded.size,
                colour = excluded.colour,
                style = excluded.style,
                season = excluded.season,
                price_override_minor = excluded.price_override_minor,
                cost_override_minor = excluded.cost_override_minor,
                stock_qty = excluded.stock_qty,
                reorder_level = excluded.reorder_level,
                active = excluded.active,
                updated_at = excluded.updated_at`
            ).bind(
              v.id,
              businessId,
              branchId,
              skuId,
              v.variant_code,
              v.barcode ?? null,
              v.size ?? null,
              v.colour ?? null,
              v.style ?? null,
              v.season ?? null,
              v.price_override_minor ?? null,
              v.cost_override_minor ?? null,
              v.stock_qty,
              v.reorder_level,
              v.active ? 1 : 0,
              nowIso,
              nowIso
            )
          );
        }

        statements.push(
          env.DB.prepare(
            `UPDATE item_model_profiles SET track_variants = 1, updated_at = ? WHERE business_id = ? AND sku_id = ?`
          ).bind(nowIso, businessId, skuId)
        );

        const responseBody = { ok: true, sku_id: skuId, variants: variantsToSave };
        statements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'item_variants',
            skuId,
            responseBody,
            nowIso
          )
        );
        await runBatches(env.DB, statements);
        return jsonResponse(responseBody);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 5) Register batch / lot with expiry & perishable shelf life
    router.post('/api/v2/item-model/batches', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse(replay);

        const skuId = cleanText(body.sku_id, 80);
        const batchNo = cleanText(body.batch_no, 64);
        if (!skuId || !batchNo) {
          throw new GuardError(400, 'MISSING_BATCH_FIELDS', 'sku_id and batch_no are required.');
        }

        const warehouseId = cleanText(body.warehouse_id, 48) || 'main';
        const variantId = cleanText(body.variant_id, 80);
        await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);
        if (variantId) {
          const variant = await env.DB.prepare(
            'SELECT id FROM item_variants WHERE business_id = ? AND id = ? AND branch_id = ? AND sku_id = ? LIMIT 1'
          ).bind(businessId, variantId, branchId, skuId).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Variant was not found in this branch and SKU.');
        }
        const warehouse = await env.DB.prepare(
          'SELECT id, branch_id, active FROM warehouses WHERE business_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, warehouseId).first<{ id: string; branch_id: string; active: number }>();
        if (
          (warehouse && (warehouse.branch_id !== branchId || Number(warehouse.active) !== 1)) ||
          (!warehouse && warehouseId !== 'main' && warehouseId !== 'default')
        ) {
          throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse was not found in this branch.');
        }
        const requestedBatchId = cleanText(body.id, 80);
        if (requestedBatchId) {
          const existingBatch = await env.DB.prepare(
            'SELECT business_id, branch_id, sku_id FROM item_batches WHERE id = ? LIMIT 1'
          ).bind(requestedBatchId).first<{ business_id: string; branch_id: string; sku_id: string }>();
          if (existingBatch && (existingBatch.business_id !== businessId ||
            existingBatch.branch_id !== branchId || existingBatch.sku_id !== skuId)) {
            throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch was not found in this business, branch and SKU.');
          }
        }
        const lotCode = cleanText(body.lot_code, 64);
        const receivedDate = cleanIsoDate(body.received_date, todayIsoDate())!;
        const mfgDate = cleanIsoDate(body.mfg_date);
        const shelfLifeDays =
          body.shelf_life_days !== undefined && body.shelf_life_days !== null && body.shelf_life_days !== ''
            ? Math.max(1, cleanInt(body.shelf_life_days, 1))
            : null;
        const explicitExpiry = cleanIsoDate(body.expiry_date);
        const expiryDate =
          explicitExpiry ||
          (shelfLifeDays
            ? computeExpiryDateFromShelfLife(mfgDate || receivedDate, shelfLifeDays)
            : null);

        const qtyOnHand = Math.max(0, cleanNum(body.qty_on_hand, 0));
        const qtyReserved = Math.max(0, cleanNum(body.qty_reserved, 0));
        const unitCostMinor =
          body.unit_cost_minor !== undefined
            ? Math.max(0, cleanInt(body.unit_cost_minor, 0))
            : kesToMinorInt(cleanNum(body.unit_cost_kes, 0));
        const status = VALID_BATCH_STATUS.has(body.status as BatchStatus)
          ? (body.status as BatchStatus)
          : qtyOnHand <= 0
            ? 'EXHAUSTED'
            : 'ACTIVE';
        const notes = cleanText(body.notes, 240);
        const id = cleanText(body.id, 80) || nextId('bat');
        const nowIso = new Date().toISOString();

        const batch: ItemBatchLotRecord = {
          id,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          sku_id: skuId,
          variant_id: variantId,
          batch_no: batchNo,
          lot_code: lotCode,
          mfg_date: mfgDate,
          expiry_date: expiryDate,
          shelf_life_days: shelfLifeDays,
          received_date: receivedDate,
          qty_on_hand: qtyOnHand,
          qty_reserved: qtyReserved,
          unit_cost_minor: unitCostMinor,
          status,
          notes,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const responseBody = { ok: true, batch };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO item_batches (
              id, business_id, branch_id, warehouse_id, sku_id, variant_id,
              batch_no, lot_code, mfg_date, expiry_date, shelf_life_days,
              received_date, qty_on_hand, qty_reserved, unit_cost_minor, status,
              notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              lot_code = excluded.lot_code,
              mfg_date = excluded.mfg_date,
              expiry_date = excluded.expiry_date,
              shelf_life_days = excluded.shelf_life_days,
              qty_on_hand = excluded.qty_on_hand,
              qty_reserved = excluded.qty_reserved,
              unit_cost_minor = excluded.unit_cost_minor,
              status = excluded.status,
              notes = excluded.notes,
              updated_at = excluded.updated_at
            WHERE item_batches.business_id = excluded.business_id
              AND item_batches.branch_id = excluded.branch_id
              AND item_batches.sku_id = excluded.sku_id`
          ).bind(
            id,
            businessId,
            branchId,
            warehouseId,
            skuId,
            variantId,
            batchNo,
            lotCode,
            mfgDate,
            expiryDate,
            shelfLifeDays,
            receivedDate,
            qtyOnHand,
            qtyReserved,
            unitCostMinor,
            status,
            notes,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `UPDATE item_model_profiles SET track_batches = 1, updated_at = ? WHERE business_id = ? AND sku_id = ?`
          ).bind(nowIso, businessId, skuId),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'item_batches',
            id,
            responseBody,
            nowIso
          ),
        ]);

        return jsonResponse(responseBody, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 6) Register serial numbers / IMEI units
    router.post('/api/v2/item-model/serials', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse(replay);

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);

        const warehouseId = cleanText(body.warehouse_id, 48) || 'main';
        if (warehouseId !== 'main' && warehouseId !== 'default') {
          const warehouse = await env.DB.prepare(
            'SELECT id FROM warehouses WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1'
          ).bind(businessId, warehouseId, branchId).first<{ id: string }>();
          if (!warehouse) throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse was not found in this branch.');
        }
        const rawList = Array.isArray(body.serials)
          ? (body.serials as Array<Record<string, unknown>>).slice(0, 100)
          : [body];
        const enforceImeiLuhn = body.skip_imei_luhn !== true;
        const nowIso = new Date().toISOString();

        const preparedItems = rawList.map((item) => ({
          item,
          serialNo: cleanText(item.serial_no, 80),
          id: cleanText(item.id, 80) || nextId('ser'),
          variantId: cleanText(item.variant_id, 80),
          batchId: cleanText(item.batch_id, 80),
        }));
        const uniqueNonEmptyKeys = (values: Array<string | null>): string[] =>
          [...new Set(values.filter((value): value is string => Boolean(value)))];
        const serialNoKeys = uniqueNonEmptyKeys(preparedItems.map((x) => x.serialNo));
        const serialIdKeys = uniqueNonEmptyKeys(preparedItems.map((x) => x.id));
        const variantKeys = uniqueNonEmptyKeys(preparedItems.map((x) => x.variantId));
        const batchKeys = uniqueNonEmptyKeys(preparedItems.map((x) => x.batchId));

        const loadByKeys = async <T>(
          keys: string[],
          sqlPrefix: string,
          prefixValues: unknown[] = []
        ): Promise<T[]> => {
          if (keys.length === 0) return [];
          const chunks = [];
          for (let i = 0; i < keys.length; i += 90) chunks.push(keys.slice(i, i + 90));
          const results = await Promise.all(chunks.map(async (chunk) => {
            const placeholders = chunk.map(() => '?').join(', ');
            const res = await env.DB.prepare(`${sqlPrefix} (${placeholders})`)
              .bind(...prefixValues, ...chunk)
              .all<T>();
            return res.results || [];
          }));
          return results.flat();
        };

        const [variantRows, batchRows, serialRows, ownIdRows, foreignIdRows] = await Promise.all([
          loadByKeys<{ id: string }>(
            variantKeys,
            'SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id IN',
            [businessId, branchId, skuId]
          ),
          loadByKeys<{ id: string }>(
            batchKeys,
            'SELECT id FROM item_batches WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id IN',
            [businessId, branchId, skuId]
          ),
          loadByKeys<{ serial_no: string; branch_id: string; sku_id: string }>(
            serialNoKeys,
            'SELECT serial_no, branch_id, sku_id FROM item_serial_units WHERE business_id = ? AND serial_no IN',
            [businessId]
          ),
          loadByKeys<{ id: string; business_id: string; branch_id: string; sku_id: string }>(
            serialIdKeys,
            'SELECT id, business_id, branch_id, sku_id FROM item_serial_units WHERE business_id = ? AND id IN',
            [businessId]
          ),
          loadByKeys<{ id: string; business_id: string; branch_id: string; sku_id: string }>(
            serialIdKeys,
            'SELECT id, business_id, branch_id, sku_id FROM item_serial_units WHERE business_id != ? AND id IN',
            [businessId]
          ),
        ]);
        const validVariantIds = new Set(variantRows.map((row) => row.id));
        const validBatchIds = new Set(batchRows.map((row) => row.id));
        const existingBySerial = new Map(serialRows.map((row) => [row.serial_no, row]));
        const existingById = new Map([...ownIdRows, ...foreignIdRows].map((row) => [row.id, row]));

        const serialRecords: ItemSerialUnitRecord[] = [];
        const statements: D1Statement[] = [];

        for (const prepared of preparedItems) {
          const item = prepared.item;
          const serialNo = prepared.serialNo;
          if (!serialNo) {
            throw new GuardError(400, 'MISSING_SERIAL_NO', 'Each entry requires a serial_no.');
          }
          let imei1 = cleanText(item.imei_1, 32);
          let imei2 = cleanText(item.imei_2, 32);
          if (imei1 && enforceImeiLuhn) {
            const check = validateImeiLuhn(imei1);
            if (!check.valid) {
              throw new GuardError(400, 'INVALID_IMEI', `${serialNo}: ${check.reason}`);
            }
            imei1 = check.normalized;
          }
          if (imei2 && enforceImeiLuhn) {
            const check2 = validateImeiLuhn(imei2);
            if (!check2.valid) {
              throw new GuardError(400, 'INVALID_IMEI', `${serialNo} IMEI2: ${check2.reason}`);
            }
            imei2 = check2.normalized;
          }

          const id = prepared.id;
          const variantId = prepared.variantId;
          const batchId = prepared.batchId;
          if (variantId && !validVariantIds.has(variantId)) {
            throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Variant was not found in this branch and SKU.');
          }
          if (batchId && !validBatchIds.has(batchId)) {
            throw new GuardError(404, 'BATCH_NOT_FOUND', 'Batch was not found in this branch and SKU.');
          }
          const existingSerial = existingBySerial.get(serialNo);
          if (existingSerial && (existingSerial.branch_id !== branchId || existingSerial.sku_id !== skuId)) {
            throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial was not found in this branch and SKU.');
          }
          const existingId = existingById.get(id);
          if (existingId && (existingId.business_id !== businessId ||
            existingId.branch_id !== branchId || existingId.sku_id !== skuId)) {
            throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial was not found in this business, branch and SKU.');
          }
          const status = (cleanText(item.status, 24) || 'IN_STOCK') as ItemSerialUnitRecord['status'];
          const rec: ItemSerialUnitRecord = {
            id,
            business_id: businessId,
            branch_id: branchId,
            warehouse_id: warehouseId,
            sku_id: skuId,
            variant_id: variantId,
            batch_id: batchId,
            serial_no: serialNo,
            imei_1: imei1,
            imei_2: imei2,
            asset_tag: cleanText(item.asset_tag, 48),
            condition_grade: cleanText(item.condition_grade, 48),
            warranty_months:
              item.warranty_months !== undefined && item.warranty_months !== null && item.warranty_months !== ''
                ? Math.max(0, cleanInt(item.warranty_months, 0))
                : null,
            status,
            notes: cleanText(item.notes, 200),
            created_at: nowIso,
            updated_at: nowIso,
          };
          serialRecords.push(rec);

          statements.push(
            env.DB.prepare(
              `INSERT INTO item_serial_units (
                id, business_id, branch_id, warehouse_id, sku_id, variant_id, batch_id,
                serial_no, imei_1, imei_2, asset_tag, condition_grade, warranty_months,
                status, notes, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, serial_no) DO UPDATE SET
                variant_id = excluded.variant_id,
                imei_1 = excluded.imei_1,
                imei_2 = excluded.imei_2,
                asset_tag = excluded.asset_tag,
                condition_grade = excluded.condition_grade,
                warranty_months = excluded.warranty_months,
                status = excluded.status,
                notes = excluded.notes,
                updated_at = excluded.updated_at
              WHERE item_serial_units.branch_id = excluded.branch_id
                AND item_serial_units.sku_id = excluded.sku_id`
            ).bind(
              rec.id,
              businessId,
              branchId,
              warehouseId,
              skuId,
              rec.variant_id ?? null,
              rec.batch_id ?? null,
              rec.serial_no,
              rec.imei_1 ?? null,
              rec.imei_2 ?? null,
              rec.asset_tag ?? null,
              rec.condition_grade ?? null,
              rec.warranty_months ?? null,
              rec.status,
              rec.notes ?? null,
              nowIso,
              nowIso
            )
          );
        }

        statements.push(
          env.DB.prepare(
            `UPDATE item_model_profiles SET track_serials = 1, updated_at = ? WHERE business_id = ? AND sku_id = ?`
          ).bind(nowIso, businessId, skuId)
        );

        const responseBody = { ok: true, sku_id: skuId, serials: serialRecords };
        statements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'item_serial_units',
            skuId,
            responseBody,
            nowIso
          )
        );
        try {
          await runBatches(env.DB, statements);
        } catch (dbErr) {
          const msg = dbErr instanceof Error ? dbErr.message : '';
          if (/UNIQUE constraint failed/i.test(msg)) {
            throw new GuardError(409, 'DUPLICATE_SERIAL_OR_IMEI', 'Duplicate serial number or IMEI in this business.');
          }
          throw dbErr;
        }
        return jsonResponse(responseBody, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 7) Bounded FEFO picking resolution & optional batch deduction
    router.post('/api/v2/item-model/fefo-pick', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const commitPick = body.commit === true;
        const idempotencyKey = commitPick
          ? requireIdempotencyKey(request, body)
          : cleanText(body.idempotency_key, 128) || '';
        const scopedIdempotencyKey = idempotencyKey ? `${branchId}:${idempotencyKey}` : '';

        if (commitPick && scopedIdempotencyKey) {
          const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
          if (replay) return jsonResponse(replay);
        }

        const skuId = cleanText(body.sku_id, 80);
        const requestedQty = Math.max(0, cleanNum(body.qty, 0));
        if (!skuId || requestedQty <= 0) {
          throw new GuardError(400, 'INVALID_FEFO_PICK', 'sku_id and positive qty are required.');
        }

        const asOfDate = cleanIsoDate(body.as_of_date, todayIsoDate())!;
        const variantId = cleanText(body.variant_id, 80);

        const [profileRow, batchRes, policies] = await Promise.all([
          env.DB.prepare(
            `SELECT * FROM item_model_profiles WHERE business_id = ? AND sku_id = ? LIMIT 1`
          )
            .bind(businessId, skuId)
            .first<Record<string, unknown>>(),
          env.DB.prepare(
            `SELECT * FROM item_batches
             WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND status = 'ACTIVE'
             ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_date ASC
             LIMIT 50`
          )
            .bind(businessId, branchId, skuId)
            .all<Record<string, unknown>>(),
          ensureItemModelPolicies(
            env.DB,
            businessId,
            branchId,
            cleanText(body.vertical_id, 64) || '*'
          ),
        ]);

        const profile = profileRow ? mapProfileRow(profileRow) : null;
        const minDaysPolicy = resolveEffectiveItemModelPolicy(policies, {
          business_id: businessId,
          branch_id: branchId,
          vertical_id: cleanText(body.vertical_id, 64) || '*',
          policy_code: 'FEFO_MIN_REMAINING_DAYS',
          as_of_date: asOfDate,
        });
        const alertPolicy = resolveEffectiveItemModelPolicy(policies, {
          business_id: businessId,
          branch_id: branchId,
          vertical_id: cleanText(body.vertical_id, 64) || '*',
          policy_code: 'NEAR_EXPIRY_ALERT_DAYS',
          as_of_date: asOfDate,
        });

        const minSellRemainingDays =
          profile?.min_sell_remaining_days ??
          Math.max(0, Number(minDaysPolicy?.policy_value_int || 0));
        const nearAlertDays = Math.max(1, Number(alertPolicy?.policy_value_int || 14));

        const batches = (batchRes.results || []).map(mapBatchRow);
        const allocation = allocateFefoBatches(batches, requestedQty, {
          as_of_date: asOfDate,
          variant_id: variantId,
          min_sell_remaining_days: minSellRemainingDays,
          near_expiry_alert_days: nearAlertDays,
          picking_policy:
            profile?.picking_policy && profile.picking_policy !== 'NONE'
              ? profile.picking_policy
              : 'FEFO',
        });

        if (commitPick && allocation.allocations.length > 0) {
          const nowIso = new Date().toISOString();
          const statements: D1Statement[] = [];
          const batchById = new Map(batches.map((b) => [b.id, b]));
          for (const line of allocation.allocations) {
            const b = batchById.get(line.batch_id);
            if (!b) continue;
            const nextQty = Math.max(0, b.qty_on_hand - line.qty_allocated);
            const nextStatus: BatchStatus = nextQty <= 0.0001 ? 'EXHAUSTED' : b.status;
            statements.push(
              env.DB.prepare(
                `UPDATE item_batches
                 SET qty_on_hand = ?, status = ?, updated_at = ?
                 WHERE id = ? AND business_id = ? AND branch_id = ?`
              ).bind(nextQty, nextStatus, nowIso, b.id, businessId, branchId)
            );
          }
          const responseBody = { ok: true, committed: true, allocation };
          if (idempotencyKey) {
            statements.push(
              buildIdempotencyStatement(
                env.DB,
                businessId,
                scopedIdempotencyKey,
                'item_batches_pick',
                skuId,
                responseBody,
                nowIso
              )
            );
          }
          await runBatches(env.DB, statements);
          return jsonResponse(responseBody);
        }

        return jsonResponse({ ok: true, committed: false, allocation });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 8) Rental & serialised asset issuance / return with balanced ledger journals
    router.post('/api/v2/item-model/rentals', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const action = body.action === 'return' ? 'return' : 'issue';
        let scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        if (action === 'issue') {
          const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
          if (replay) return jsonResponse(replay);
        }
        const nowIso = new Date().toISOString();
        const entryDate = cleanIsoDate(body.entry_date, todayIsoDate())!;
        const legalEntityId = resolveLegalEntityId(ctx, branchId);
        const actorUid = effectiveActorUid(ctx);
        const statements: D1Statement[] = [];

        if (action === 'issue') {
          const skuId = cleanText(body.sku_id, 80);
          const customerName = cleanText(body.customer_name, 120);
          if (!skuId || !customerName) {
            throw new GuardError(
              400,
              'MISSING_RENTAL_FIELDS',
              'sku_id and customer_name are required to issue a rental contract.'
            );
          }
          await assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId);
          const variantId = cleanText(body.variant_id, 80);
          if (variantId) {
            const variant = await env.DB.prepare(
              'SELECT id FROM item_variants WHERE business_id = ? AND id = ? AND branch_id = ? AND sku_id = ? LIMIT 1'
            ).bind(businessId, variantId, branchId, skuId).first<{ id: string }>();
            if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Variant was not found in this branch and SKU.');
          }
          const serialUnitId = cleanText(body.serial_unit_id, 80);
          if (serialUnitId) {
            const serialRow = await env.DB.prepare(
              `SELECT id, status, branch_id, sku_id FROM item_serial_units WHERE id = ? AND business_id = ? LIMIT 1`
            )
              .bind(serialUnitId, businessId)
              .first<{ id: string; status: string; branch_id: string; sku_id: string }>();
            if (!serialRow || serialRow.branch_id !== branchId || serialRow.sku_id !== skuId) {
              throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serialised asset was not found in this branch and SKU.');
            }
            if (serialRow.status !== 'IN_STOCK' && serialRow.status !== 'RETURNED') {
              throw new GuardError(
                409,
                'ASSET_UNAVAILABLE',
                `Asset is currently '${serialRow.status}' and cannot be rented out.`
              );
            }
          }

          const rateUnit = VALID_RENTAL_RATE_UNITS.has(body.rate_unit as RentalRateUnit)
            ? (body.rate_unit as RentalRateUnit)
            : 'day';
          const rateMinor =
            body.rate_minor !== undefined
              ? Math.max(0, cleanInt(body.rate_minor, 0))
              : kesToMinorInt(cleanNum(body.rate_kes, 0));
          const depositMinor =
            body.deposit_minor !== undefined
              ? Math.max(0, cleanInt(body.deposit_minor, 0))
              : kesToMinorInt(cleanNum(body.deposit_kes, 0));
          const periodsBilled = Math.max(1, cleanInt(body.periods_billed, 1));
          const quote = calculateRentalQuoteMinor({
            rate_minor: rateMinor,
            periods: periodsBilled,
            deposit_minor: depositMinor,
          });
          const paymentMethod = cleanText(body.payment_method, 32) || 'cash';
          const contractId = nextId('rent');
          const startAt = cleanText(body.start_at, 32) || nowIso;
          const dueAt = cleanText(body.due_at, 32) || nowIso;

          let journalId: string | null = null;
          if (quote.total_due_upfront_minor > 0) {
            const cashAcct = rentalCashAccountCode(paymentMethod);
            const journalCheck = buildRentalJournalEntry({
              journal_id: nextId('jrn'),
              business_id: businessId,
              branch_id: branchId,
              entry_date: entryDate,
              contract_id: contractId,
              action: 'issue',
              payment_account_code: cashAcct,
              rental_charge_minor: quote.rental_charge_minor,
              deposit_minor: quote.deposit_minor,
              created_by: actorUid,
            });
            const linesInput: PostingLineInput[] = (journalCheck.lines || []).map((l) => ({
              account_code: l.account_code,
              debit_minor: kesToMinorInt(l.debit_kes),
              credit_minor: kesToMinorInt(l.credit_kes),
              branch_id: branchId,
              line_memo: l.line_memo,
            }));
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              {
                id: journalCheck.id,
                business_id: businessId,
                legal_entity_id: legalEntityId,
                branch_id: branchId,
                entry_date: entryDate,
                source_type: 'MANUAL',
                source_id: contractId,
                memo: journalCheck.memo,
                currency: 'KES',
                created_by: actorUid,
                lines: linesInput,
              },
              `${scopedIdempotencyKey}:jrn_issue`
            );
            journalId = posted.journal_id;
            statements.push(...posted.statements);
          }

          if (serialUnitId) {
            statements.push(
              env.DB.prepare(
                `UPDATE item_serial_units
                 SET status = 'RENTED_OUT', rental_contract_id = ?, updated_at = ?
                 WHERE id = ? AND business_id = ? AND branch_id = ? AND sku_id = ?`
              ).bind(contractId, nowIso, serialUnitId, businessId, branchId, skuId)
            );
          }

          const contract: ItemRentalContractRecord = {
            id: contractId,
            business_id: businessId,
            branch_id: branchId,
            sku_id: skuId,
            variant_id: variantId,
            serial_unit_id: serialUnitId,
            customer_name: customerName,
            customer_phone: cleanText(body.customer_phone, 32),
            start_at: startAt,
            due_at: dueAt,
            returned_at: null,
            rate_unit: rateUnit,
            rate_minor: rateMinor,
            deposit_minor: quote.deposit_minor,
            periods_billed: periodsBilled,
            total_charge_minor: quote.rental_charge_minor,
            damage_fee_minor: 0,
            deposit_refund_minor: 0,
            payment_method: paymentMethod,
            status: 'ACTIVE',
            journal_id: journalId,
            return_journal_id: null,
            notes: cleanText(body.notes, 240),
            idempotency_key: scopedIdempotencyKey,
            created_by: actorUid,
            created_at: nowIso,
            updated_at: nowIso,
          };

          statements.push(
            env.DB.prepare(
              `INSERT INTO item_rental_contracts (
                id, business_id, branch_id, sku_id, variant_id, serial_unit_id,
                customer_name, customer_phone, start_at, due_at, returned_at,
                rate_unit, rate_minor, deposit_minor, periods_billed,
                total_charge_minor, damage_fee_minor, deposit_refund_minor,
                payment_method, status, journal_id, notes, idempotency_key,
                created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, 0, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
            ).bind(
              contract.id,
              businessId,
              branchId,
              contract.sku_id,
              contract.variant_id ?? null,
              contract.serial_unit_id ?? null,
              contract.customer_name,
              contract.customer_phone ?? null,
              contract.start_at,
              contract.due_at,
              contract.rate_unit,
              contract.rate_minor,
              contract.deposit_minor,
              contract.periods_billed,
              contract.total_charge_minor,
              contract.payment_method,
              contract.journal_id ?? null,
              contract.notes ?? null,
              scopedIdempotencyKey,
              actorUid,
              nowIso,
              nowIso
            )
          );

          const responseBody = { ok: true, contract };
          statements.push(
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'item_rental_contracts',
              contract.id,
              responseBody,
              nowIso
            )
          );
          await runBatches(env.DB, statements);
          return jsonResponse(responseBody, 201);
        }

        // action === 'return'
        const contractId = cleanText(body.contract_id, 80);
        if (!contractId) {
          throw new GuardError(400, 'MISSING_CONTRACT', 'contract_id is required to settle a return.');
        }
        const existing = await env.DB.prepare(
          `SELECT * FROM item_rental_contracts WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(contractId, businessId)
          .first<ItemRentalContractRecord>();
        if (!existing) {
          throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Rental contract not found.');
        }
        const contractBranchId = resolveBranchId(ctx, existing.branch_id);
        requirePermission(ctx, 'sales.create', contractBranchId);
        scopedIdempotencyKey = `${contractBranchId}:${idempotencyKey}`;
        const returnReplay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (returnReplay) return jsonResponse(returnReplay);
        if (existing.serial_unit_id) {
          const serial = await env.DB.prepare(
            `SELECT id FROM item_serial_units
             WHERE id = ? AND business_id = ? AND branch_id = ? AND rental_contract_id = ? LIMIT 1`
          ).bind(existing.serial_unit_id, businessId, contractBranchId, existing.id)
            .first<{ id: string }>();
          if (!serial) throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Rental asset was not found in this contract branch.');
        }
        if (existing.status === 'RETURNED') {
          throw new GuardError(409, 'ALREADY_RETURNED', 'Rental contract has already been returned.');
        }

        const damageFeeMinor =
          body.damage_fee_minor !== undefined
            ? Math.max(0, cleanInt(body.damage_fee_minor, 0))
            : kesToMinorInt(cleanNum(body.damage_fee_kes, 0));
        const cappedDamage = Math.min(existing.deposit_minor, damageFeeMinor);
        const refundMinor = Math.max(0, existing.deposit_minor - cappedDamage);

        let returnJournalId: string | null = null;
        if (existing.deposit_minor > 0) {
          const cashAcct = rentalCashAccountCode(existing.payment_method);
          const journalCheck = buildRentalJournalEntry({
            journal_id: nextId('jrn'),
            business_id: businessId,
            branch_id: existing.branch_id,
            entry_date: entryDate,
            contract_id: existing.id,
            action: 'return',
            payment_account_code: cashAcct,
            rental_charge_minor: existing.total_charge_minor,
            deposit_minor: existing.deposit_minor,
            damage_fee_minor: cappedDamage,
            deposit_refund_minor: refundMinor,
            created_by: actorUid,
          });
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            {
              id: journalCheck.id,
              business_id: businessId,
              legal_entity_id: resolveLegalEntityId(ctx, existing.branch_id),
              branch_id: existing.branch_id,
              entry_date: entryDate,
              source_type: 'MANUAL',
              source_id: existing.id,
              memo: journalCheck.memo,
              currency: 'KES',
              created_by: actorUid,
              lines: (journalCheck.lines || []).map((l) => ({
                account_code: l.account_code,
                debit_minor: kesToMinorInt(l.debit_kes),
                credit_minor: kesToMinorInt(l.credit_kes),
                branch_id: existing.branch_id,
                line_memo: l.line_memo,
              })),
            },
            `${scopedIdempotencyKey}:jrn_return`
          );
          returnJournalId = posted.journal_id;
          statements.push(...posted.statements);
        }

        if (existing.serial_unit_id) {
          statements.push(
            env.DB.prepare(
              `UPDATE item_serial_units
               SET status = 'IN_STOCK', rental_contract_id = NULL, updated_at = ?
               WHERE id = ? AND business_id = ? AND branch_id = ? AND rental_contract_id = ?`
            ).bind(nowIso, existing.serial_unit_id, businessId, contractBranchId, existing.id)
          );
        }

        statements.push(
          env.DB.prepare(
            `UPDATE item_rental_contracts
             SET returned_at = ?, damage_fee_minor = ?, deposit_refund_minor = ?,
                 status = 'RETURNED', return_journal_id = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(nowIso, cappedDamage, refundMinor, returnJournalId, nowIso, existing.id, businessId, contractBranchId)
        );

        const updatedContract: ItemRentalContractRecord = {
          ...existing,
          returned_at: nowIso,
          damage_fee_minor: cappedDamage,
          deposit_refund_minor: refundMinor,
          status: 'RETURNED',
          return_journal_id: returnJournalId,
          updated_at: nowIso,
        };
        const responseBody = { ok: true, contract: updatedContract };
        statements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'item_rental_contracts_return',
            existing.id,
            responseBody,
            nowIso
          )
        );
        await runBatches(env.DB, statements);
        return jsonResponse(responseBody);
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
