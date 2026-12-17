import {
  aggregateMultiLocationVariantStock,
  ApparelFashionDomainError,
  assertCanDecideStockAdjustment,
  buildCustomOrderCompletionJournal,
  buildCustomOrderDepositJournal,
  buildFashionRepairJournal,
  buildFashionStockAdjustmentJournal,
  buildReservationDepositJournal,
  computeSizeLevelSellThroughReport,
  evaluateHighValueAdjustmentControl,
  expandBulkGridVariants,
  kesToMinorInt,
  resolveActiveMarkdownPriceMinor,
  resolveEffectiveFashionPolicy,
} from '../../../src/shared/apparelFashion/engine.ts';
import type {
  ExtendedVariantStockRow,
  FashionCollectionRecord,
  FashionCollectionStatus,
  FashionCustomOrderRecord,
  FashionCustomOrderStatus,
  FashionItemValuationRecord,
  FashionJewellerySpecRecord,
  FashionMarkdownScheduleRecord,
  FashionMarkdownScope,
  FashionMarkdownStatus,
  FashionMarkdownType,
  FashionPaymentMethod,
  FashionPolicyRuleKey,
  FashionPolicyRuleRecord,
  FashionRepairOrderRecord,
  FashionRepairStatus,
  FashionReservationRecord,
  FashionReservationStatus,
  FashionStockAdjustmentRecord,
  SizeColourGridCellInput,
} from '../../../src/shared/apparelFashion/types.ts';
import { MAX_VARIANTS_PER_SKU } from '../../../src/shared/inventory/itemModel.ts';
import { base64ToBytes, sanitizeMimeType } from '../../../src/shared/storage/service.ts';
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
import { ensureBusinessCoa } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';
import { WorkerStorageService } from '../storage/service.ts';

const VALID_COLLECTION_STATUS = new Set<FashionCollectionStatus>([
  'PLANNED',
  'ACTIVE',
  'CLEARANCE',
  'ARCHIVED',
]);
const VALID_MARKDOWN_SCOPE = new Set<FashionMarkdownScope>([
  'SKU',
  'VARIANT',
  'COLLECTION',
  'CATEGORY',
]);
const VALID_MARKDOWN_TYPE = new Set<FashionMarkdownType>(['PERCENT_BPS', 'FIXED_PRICE_MINOR']);
const VALID_MARKDOWN_STATUS = new Set<FashionMarkdownStatus>([
  'SCHEDULED',
  'ACTIVE',
  'EXPIRED',
  'CANCELLED',
]);
const VALID_CUSTOM_STATUS = new Set<FashionCustomOrderStatus>([
  'QUOTED',
  'DEPOSIT_PAID',
  'IN_PRODUCTION',
  'READY',
  'COMPLETED',
  'CANCELLED',
]);
const VALID_REPAIR_STATUS = new Set<FashionRepairStatus>([
  'INTAKE',
  'IN_PROGRESS',
  'QA_READY',
  'COMPLETED',
  'CANCELLED',
]);
const VALID_RES_STATUS = new Set<FashionReservationStatus>([
  'ACTIVE',
  'CONVERTED',
  'EXPIRED',
  'CANCELLED',
]);
const VALID_PAY_METHOD = new Set<FashionPaymentMethod>(['cash', 'mpesa', 'bank']);
const VALID_POLICY_KEY = new Set<FashionPolicyRuleKey>([
  'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR',
  'CUSTOM_ORDER_MIN_DEPOSIT_BPS',
  'RESERVATION_HOLD_DAYS',
  'REPAIR_TAX_RATE_BPS',
  'VALUATION_RENEWAL_ALERT_DAYS',
]);

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function cleanNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function genDocNo(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

function scopeFashionIdempotencyKey(operation: string, branchId: string, key: string): string {
  return `fashion:${operation}:${branchId}:${key}`;
}

async function assertFashionResourceBranch(
  db: Env['DB'],
  table:
    | 'fashion_collections'
    | 'fashion_markdown_schedules'
    | 'fashion_jewellery_specs'
    | 'fashion_item_valuations'
    | 'fashion_policy_rules'
    | 'fashion_custom_orders'
    | 'fashion_repair_orders'
    | 'fashion_reservations'
    | 'fashion_stock_adjustments',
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
    throw new GuardError(403, 'FORBIDDEN', 'Apparel resource is outside the selected branch.');
  }
}

async function assertFashionDocumentReference(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  documentId: unknown,
  r2Key: unknown
): Promise<void> {
  const id = cleanText(documentId, 80);
  const key = cleanText(r2Key, 200);
  if (id) {
    const row = await db.prepare(
      'SELECT branch_id FROM documents WHERE business_id = ? AND id = ? LIMIT 1'
    ).bind(businessId, id).first<{ branch_id: string }>();
    if (!row) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Certificate document not found in this business.');
    if (row.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Certificate document is outside the selected branch.');
  }
  if (key) {
    const row = await db.prepare(
      'SELECT branch_id FROM documents WHERE business_id = ? AND r2_key = ? LIMIT 1'
    ).bind(businessId, key).first<{ branch_id: string }>();
    if (!row) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Storage key is not registered to a business document.');
    if (row.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Storage key is outside the selected branch.');
  }
}

async function ensureApparelCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1010', 'Cash Till / Drawer', 'ASSET', 'DEBIT', '1005', 'cash'],
    ['1020', 'M-Pesa Till / Paybill Settlement', 'ASSET', 'DEBIT', '1005', 'mpesa'],
    ['1030', 'Bank Operating Account', 'ASSET', 'DEBIT', '1005', 'bank'],
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['2320', 'Customer Deposits & Custom Order Retainers', 'LIABILITY', 'CREDIT', '2300', 'contract_liability'],
    ['4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4020', 'Custom Tailoring, Repair & Service Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['5105', 'Shrinkage, High-Value Adjustment & Write-Down', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'apparel_fashion', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureApparelPolicySeeds(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM fashion_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const nowIso = new Date().toISOString();
  const seeds: Array<[string, FashionPolicyRuleKey, number, string, string]> = [
    [
      'fpr_hv_adj',
      'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR',
      2_500_000,
      'minor',
      'Stock adjustments >= KES 25,000 require manager/owner approval before applying (NEEDS_VERIFICATION).',
    ],
    [
      'fpr_dep_bps',
      'CUSTOM_ORDER_MIN_DEPOSIT_BPS',
      3000,
      'bps',
      'Minimum recommended bespoke/custom order deposit in basis points (NEEDS_VERIFICATION).',
    ],
    [
      'fpr_res_days',
      'RESERVATION_HOLD_DAYS',
      7,
      'days',
      'Default layaway/customer hold reservation expiry window in days (NEEDS_VERIFICATION).',
    ],
    [
      'fpr_rep_tax',
      'REPAIR_TAX_RATE_BPS',
      0,
      'bps',
      'Effective-dated VAT rate bps for jewellery/fashion repairs (0 until verified against VAT registration).',
    ],
    [
      'fpr_val_days',
      'VALUATION_RENEWAL_ALERT_DAYS',
      30,
      'days',
      'Alert window prior to item insurance policy expiry (NEEDS_VERIFICATION).',
    ],
  ];

  await runBatches(
    db,
    seeds.map(([suffix, key, valInt, unit, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO fashion_policy_rules (
            id, business_id, branch_id, rule_key, value_int, unit, effective_from,
            verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2025-01-01', 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
        )
        .bind(`${businessId}_${suffix}`, businessId, key, valInt, unit, notes, actorUid, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

function mapVariantStockRow(row: Record<string, unknown>): ExtendedVariantStockRow {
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
    collection_id: row.collection_id ? String(row.collection_id) : null,
    price_override_minor:
      row.price_override_minor !== null && row.price_override_minor !== undefined
        ? Number(row.price_override_minor)
        : null,
    cost_override_minor:
      row.cost_override_minor !== null && row.cost_override_minor !== undefined
        ? Number(row.cost_override_minor)
        : null,
    stock_qty: Number(row.stock_qty || 0),
    reserved_qty: Number(row.reserved_qty || 0),
    reorder_level: Number(row.reorder_level || 0),
    active: Number(row.active ?? 1) === 1,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapSpecRow(row: Record<string, unknown>): FashionJewellerySpecRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    sku_id: String(row.sku_id),
    variant_id: row.variant_id ? String(row.variant_id) : null,
    material_type: String(row.material_type || ''),
    metal_type: row.metal_type ? String(row.metal_type) : null,
    metal_purity_karat: row.metal_purity_karat ? String(row.metal_purity_karat) : null,
    precious_metal_weight_grams: Number(row.precious_metal_weight_grams || 0),
    gemstone_type: row.gemstone_type ? String(row.gemstone_type) : null,
    gemstone_carat: Number(row.gemstone_carat || 0),
    gemstone_cut_clarity: row.gemstone_cut_clarity ? String(row.gemstone_cut_clarity) : null,
    hallmark_no: row.hallmark_no ? String(row.hallmark_no) : null,
    certificate_no: row.certificate_no ? String(row.certificate_no) : null,
    certificate_issuer: row.certificate_issuer ? String(row.certificate_issuer) : null,
    certificate_doc_id: row.certificate_doc_id ? String(row.certificate_doc_id) : null,
    certificate_r2_key: row.certificate_r2_key ? String(row.certificate_r2_key) : null,
    is_high_value: Number(row.is_high_value || 0) === 1,
    appraised_value_minor: Number(row.appraised_value_minor || 0),
    verification_status:
      row.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    notes: row.notes ? String(row.notes) : null,
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapAdjustmentRow(row: Record<string, unknown>): FashionStockAdjustmentRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    adjustment_no: String(row.adjustment_no),
    sku_id: String(row.sku_id),
    variant_id: row.variant_id ? String(row.variant_id) : null,
    item_name: String(row.item_name || ''),
    qty_delta: Number(row.qty_delta || 0),
    unit_value_minor: Number(row.unit_value_minor || 0),
    total_value_minor: Number(row.total_value_minor || 0),
    reason_code: String(row.reason_code || 'COUNT_VARIANCE'),
    notes: row.notes ? String(row.notes) : null,
    requires_approval: Number(row.requires_approval || 0) === 1,
    status: String(row.status || 'PENDING_APPROVAL') as FashionStockAdjustmentRecord['status'],
    requested_by: String(row.requested_by || ''),
    approved_by: row.approved_by ? String(row.approved_by) : null,
    decided_at: row.decided_at ? String(row.decided_at) : null,
    rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
    journal_id: row.journal_id ? String(row.journal_id) : null,
    idempotency_key: row.idempotency_key ? String(row.idempotency_key) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

async function handleDomainError(err: unknown): Promise<never> {
  if (err instanceof ApparelFashionDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
  throw err;
}

export const apparelFashionModule: WorkerModule = {
  name: 'apparel_fashion',
  register(router) {
    // 1. Bootstrap full Apparel, Footwear, Fashion & Jewellery console state
    router.get('/api/v2/apparel-fashion/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const actorUid = effectiveActorUid(ctx);
      const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
      const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
      const isBranchRestricted = ctx.role === 'cashier' || (activeAssignments.length > 0 && !hasBroadScope);
      if (!isBranchRestricted) await ensureApparelPolicySeeds(env.DB, businessId, actorUid);

      const branchClause = branchId ? 'AND branch_id = ?' : '';
      const branchParams = branchId ? [businessId, branchId] : [businessId];
      const markdownBranchClause = branchId ? "AND (branch_id = ? OR branch_id = '*')" : '';
      const markdownBranchParams = branchId ? [businessId, branchId] : [businessId];

      const [
        collectionsRes,
        markdownsRes,
        specsRes,
        customOrdersRes,
        repairsRes,
        reservationsRes,
        valuationsRes,
        adjustmentsRes,
        policiesRes,
        variantsRes,
        skusRes,
        saleLinesRes,
        branchesRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM fashion_collections WHERE business_id = ? ${branchClause} ORDER BY year DESC, created_at DESC LIMIT 120`
        )
          .bind(...branchParams)
          .all<FashionCollectionRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_markdown_schedules WHERE business_id = ? ${markdownBranchClause} ORDER BY effective_from DESC, created_at DESC LIMIT 120`
        )
          .bind(...markdownBranchParams)
          .all<FashionMarkdownScheduleRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_jewellery_specs WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 200`
        )
          .bind(...branchParams)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_custom_orders WHERE business_id = ? ${branchClause} ORDER BY created_at DESC LIMIT 150`
        )
          .bind(...branchParams)
          .all<FashionCustomOrderRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_repair_orders WHERE business_id = ? ${branchClause} ORDER BY created_at DESC LIMIT 150`
        )
          .bind(...branchParams)
          .all<FashionRepairOrderRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_reservations WHERE business_id = ? ${branchClause} ORDER BY expires_at ASC, created_at DESC LIMIT 150`
        )
          .bind(...branchParams)
          .all<FashionReservationRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_item_valuations WHERE business_id = ? ${branchClause} ORDER BY policy_expiry_date ASC, created_at DESC LIMIT 150`
        )
          .bind(...branchParams)
          .all<FashionItemValuationRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_stock_adjustments WHERE business_id = ? ${branchClause} ORDER BY created_at DESC LIMIT 150`
        )
          .bind(...branchParams)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM fashion_policy_rules WHERE business_id = ? AND (? = '__consolidated__' OR branch_id = '*' OR branch_id = ?) ORDER BY effective_from DESC LIMIT 60`
        )
          .bind(businessId, branchScope, branchScope)
          .all<FashionPolicyRuleRecord>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM item_variants WHERE business_id = ? AND active = 1 ${branchClause} ORDER BY updated_at DESC LIMIT 250`
        )
          .bind(...branchParams)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT s.id, s.sku_code, s.name, s.category, s.unit, s.sell_price_minor, s.cost_price_minor,
                  COALESCE((SELECT SUM(qty) FROM vendor_stock_levels l WHERE l.business_id = s.business_id AND l.sku_id = s.id AND l.deleted_at IS NULL AND (? = '__consolidated__' OR l.branch_id = ?)), 0) AS total_stock_qty
           FROM vendor_skus s
           WHERE s.business_id = ? AND s.deleted_at IS NULL
           ORDER BY s.updated_at DESC
           LIMIT 200`
        )
          .bind(branchScope, branchScope, businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT sku_id, qty, total_minor FROM vendor_sale_lines WHERE business_id = ? AND deleted_at IS NULL ${branchClause} ORDER BY updated_at DESC LIMIT 250`
        )
          .bind(...branchParams)
          .all<{ sku_id: string; qty: number; total_minor: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT id, code, name FROM branches WHERE business_id = ? AND active = 1 AND (? = '__consolidated__' OR id = ?) ORDER BY is_default DESC, name ASC LIMIT 40`
        )
          .bind(businessId, branchScope, branchScope)
          .all<{ id: string; code: string; name: string }>()
          .catch(() => ({ results: [] })),
      ]);

      const variants = (variantsRes.results || []).map(mapVariantStockRow);
      const collections = collectionsRes.results || [];
      const multiLocation = aggregateMultiLocationVariantStock(variants);
      const sellThrough = computeSizeLevelSellThroughReport({
        as_of_date: todayIsoDate(),
        variants,
        collections,
        sales_lines: (saleLinesRes.results || []).map((l) => ({
          sku_id: String(l.sku_id),
          qty: Number(l.qty || 0),
          revenue_minor: Number(l.total_minor || 0),
        })),
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        collections,
        markdowns: markdownsRes.results || [],
        jewellery_specs: (specsRes.results || []).map(mapSpecRow),
        custom_orders: customOrdersRes.results || [],
        repairs: repairsRes.results || [],
        reservations: reservationsRes.results || [],
        valuations: valuationsRes.results || [],
        stock_adjustments: (adjustmentsRes.results || []).map(mapAdjustmentRow),
        policies: policiesRes.results || [],
        variants,
        multi_location: multiLocation,
        sell_through: sellThrough,
        skus: (skusRes.results || []).map((s) => ({
          id: String(s.id),
          sku_code: String(s.sku_code || s.id),
          name: String(s.name || ''),
          category: String(s.category || ''),
          unit: String(s.unit || 'piece'),
          sell_price_minor: Number(s.sell_price_minor || 0),
          cost_price_minor: Number(s.cost_price_minor || 0),
          total_stock_qty: Number(s.total_stock_qty || 0),
        })),
        branches:
          (branchesRes.results || []).length > 0
            ? branchesRes.results
            : [{ id: 'main', code: 'MAIN', name: 'Main Branch' }],
      });
    });

    // 2. Style & Season Collections
    router.post('/api/v2/apparel-fashion/collections', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('collections', branchId, requireIdempotencyKey(request, body));

        const name = cleanText(body.name, 100);
        const seasonName = cleanText(body.season_name, 60) || 'All-Season';
        if (!name) {
          throw new GuardError(400, 'MISSING_NAME', 'Collection name is required.');
        }

        const code =
          cleanText(body.collection_code, 32)?.toUpperCase() ||
          `COL-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const status = VALID_COLLECTION_STATUS.has(body.status as FashionCollectionStatus)
          ? (body.status as FashionCollectionStatus)
          : 'ACTIVE';
        const existingByCode = await env.DB.prepare(
          'SELECT id, branch_id FROM fashion_collections WHERE business_id = ? AND collection_code = ? LIMIT 1'
        ).bind(businessId, code).first<{ id: string; branch_id: string }>();
        if (existingByCode && existingByCode.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Collection code is already used by another branch.');
        }
        const requestedId = cleanText(body.id, 80);
        if (existingByCode && requestedId && requestedId !== existingByCode.id) {
          throw new GuardError(409, 'COLLECTION_ID_CONFLICT', 'Collection code already belongs to another collection ID.');
        }
        const id = requestedId || existingByCode?.id || nextId('fcol');
        await assertFashionResourceBranch(env.DB, 'fashion_collections', businessId, id, branchId);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const nowIso = new Date().toISOString();

        const collection: FashionCollectionRecord = {
          id,
          business_id: businessId,
          branch_id: branchId,
          collection_code: code,
          name,
          style_tag: cleanText(body.style_tag, 60),
          season_name: seasonName,
          year: Math.max(2000, Math.min(2100, cleanInt(body.year, new Date().getFullYear()))),
          launch_date: cleanText(body.launch_date, 16),
          end_date: cleanText(body.end_date, 16),
          target_sell_through_bps: Math.max(
            0,
            Math.min(10_000, cleanInt(body.target_sell_through_bps, 7500))
          ),
          status,
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, collection };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO fashion_collections (
              id, business_id, branch_id, collection_code, name, style_tag, season_name, year,
              launch_date, end_date, target_sell_through_bps, status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, collection_code) DO UPDATE SET
              name = excluded.name,
              style_tag = excluded.style_tag,
              season_name = excluded.season_name,
              year = excluded.year,
              launch_date = excluded.launch_date,
              end_date = excluded.end_date,
              target_sell_through_bps = excluded.target_sell_through_bps,
              status = excluded.status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            collection.id,
            businessId,
            branchId,
            collection.collection_code,
            collection.name,
            collection.style_tag ?? null,
            collection.season_name,
            collection.year,
            collection.launch_date ?? null,
            collection.end_date ?? null,
            collection.target_sell_through_bps,
            collection.status,
            collection.notes ?? null,
            collection.created_by ?? null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_collections',
            collection.id,
            result,
            nowIso
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 3. Bulk 2D Size x Colour Grid Entry (Multi-Location Stock Aware)
    router.post('/api/v2/apparel-fashion/variants/bulk-grid', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('variants-bulk-grid', branchId, requireIdempotencyKey(request, body));

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        const rawCells = Array.isArray(body.cells) ? (body.cells as Array<Record<string, unknown>>) : [];
        if (rawCells.length === 0) {
          throw new GuardError(400, 'MISSING_CELLS', 'Provide at least one size/colour cell.');
        }

        const skuCode = cleanText(body.sku_code, 40) || skuId.slice(0, 12);
        const style = cleanText(body.style, 60);
        const season = cleanText(body.season, 60);
        const collectionId = cleanText(body.collection_id, 80);
        const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId)
          .first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this business.');
        if (collectionId) {
          const collection = await env.DB.prepare(
            'SELECT id FROM fashion_collections WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, branchId, collectionId).first<{ id: string }>();
          if (!collection) throw new GuardError(404, 'COLLECTION_NOT_FOUND', 'Collection not found in this branch.');
        }
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const existingRes = await env.DB.prepare(
          `SELECT * FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? LIMIT 200`
        )
          .bind(businessId, branchId, skuId)
          .all<Record<string, unknown>>();
        const existing = (existingRes.results || []).map(mapVariantStockRow);

        const cells: SizeColourGridCellInput[] = rawCells
          .slice(0, MAX_VARIANTS_PER_SKU)
          .map((c) => ({
            size: String(c.size || '').trim(),
            colour: String(c.colour || '').trim(),
            qty: Math.max(0, cleanNum(c.qty, 0)),
            barcode: cleanText(c.barcode, 64),
            price_override_minor:
              c.price_override_minor !== undefined && c.price_override_minor !== null
                ? Math.max(0, cleanInt(c.price_override_minor, 0))
                : c.price_override_kes !== undefined && c.price_override_kes !== null && c.price_override_kes !== ''
                  ? kesToMinorInt(cleanNum(c.price_override_kes, 0))
                  : undefined,
            cost_override_minor:
              c.cost_override_minor !== undefined && c.cost_override_minor !== null
                ? Math.max(0, cleanInt(c.cost_override_minor, 0))
                : c.cost_override_kes !== undefined && c.cost_override_kes !== null && c.cost_override_kes !== ''
                  ? kesToMinorInt(cleanNum(c.cost_override_kes, 0))
                  : undefined,
            reorder_level: Math.max(0, cleanNum(c.reorder_level, 0)),
          }));

        const variants = expandBulkGridVariants({
          business_id: businessId,
          branch_id: branchId,
          sku_id: skuId,
          sku_code: skuCode,
          style,
          season,
          collection_id: collectionId,
          cells,
          existing,
        });

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        for (const v of variants) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO item_variants (
                id, business_id, branch_id, sku_id, variant_code, barcode,
                size, colour, style, season, collection_id,
                price_override_minor, cost_override_minor, stock_qty, reserved_qty, reorder_level,
                active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
              ON CONFLICT(business_id, branch_id, sku_id, variant_code) DO UPDATE SET
                barcode = COALESCE(excluded.barcode, item_variants.barcode),
                size = excluded.size,
                colour = excluded.colour,
                style = COALESCE(excluded.style, item_variants.style),
                season = COALESCE(excluded.season, item_variants.season),
                collection_id = COALESCE(excluded.collection_id, item_variants.collection_id),
                price_override_minor = excluded.price_override_minor,
                cost_override_minor = excluded.cost_override_minor,
                stock_qty = excluded.stock_qty,
                reorder_level = excluded.reorder_level,
                active = 1,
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
              v.collection_id ?? null,
              v.price_override_minor ?? null,
              v.cost_override_minor ?? null,
              v.stock_qty,
              v.reserved_qty,
              v.reorder_level,
              nowIso,
              nowIso
            )
          );
        }

        const totalBranchQty = variants.reduce((sum, v) => sum + v.stock_qty, 0);
        stmts.push(
          env.DB.prepare(
            `UPDATE item_model_profiles SET track_variants = 1, updated_at = ? WHERE business_id = ? AND sku_id = ?`
          ).bind(nowIso, businessId, skuId),
          env.DB.prepare(
            `INSERT INTO vendor_stock_levels (
              business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, rev, updated_at
            ) VALUES (?, ?, ?, 'default', ?, ?, 0, 0, 1, ?)
            ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
              qty = excluded.qty,
              rev = vendor_stock_levels.rev + 1,
              updated_at = excluded.updated_at`
          ).bind(businessId, skuId, branchId, totalBranchQty, totalBranchQty, nowIso)
        );

        const result = {
          ok: true,
          sku_id: skuId,
          branch_id: branchId,
          saved_count: variants.length,
          total_branch_qty: totalBranchQty,
          variants,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'item_variants_bulk_grid',
            `${skuId}:${branchId}`,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 4. Markdown Schedules (create + effective-date promo pricing execution)
    router.post('/api/v2/apparel-fashion/markdowns', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
        const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
        requirePermission(ctx, 'sales.discount', branchId === '*' ? undefined : branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('markdowns', branchScope, requireIdempotencyKey(request, body));

        const ruleName = cleanText(body.rule_name, 100);
        if (!ruleName) {
          throw new GuardError(400, 'MISSING_RULE_NAME', 'Markdown rule_name is required.');
        }

        const scopeType = VALID_MARKDOWN_SCOPE.has(body.scope_type as FashionMarkdownScope)
          ? (body.scope_type as FashionMarkdownScope)
          : 'COLLECTION';
        const markdownType = VALID_MARKDOWN_TYPE.has(body.markdown_type as FashionMarkdownType)
          ? (body.markdown_type as FashionMarkdownType)
          : 'PERCENT_BPS';
        const today = todayIsoDate();
        const effectiveFrom = cleanIsoDate(body.effective_from, today);
        const effectiveTo = cleanText(body.effective_to, 16);
        const status = VALID_MARKDOWN_STATUS.has(body.status as FashionMarkdownStatus)
          ? (body.status as FashionMarkdownStatus)
          : effectiveFrom <= today
            ? 'ACTIVE'
            : 'SCHEDULED';
        const discountBps = Math.max(0, Math.min(9500, cleanInt(body.discount_bps, 0)));
        const promoPriceMinor =
          body.promo_price_minor !== undefined && body.promo_price_minor !== null
            ? Math.max(0, cleanInt(body.promo_price_minor, 0))
            : body.promo_price_kes !== undefined && body.promo_price_kes !== null && body.promo_price_kes !== ''
              ? kesToMinorInt(cleanNum(body.promo_price_kes, 0))
              : null;

        const schedule: FashionMarkdownScheduleRecord = {
          id: cleanText(body.id, 80) || nextId('fmd'),
          business_id: businessId,
          branch_id: branchId,
          rule_name: ruleName,
          scope_type: scopeType,
          sku_id: cleanText(body.sku_id, 80),
          variant_id: cleanText(body.variant_id, 80),
          collection_id: cleanText(body.collection_id, 80),
          category_name: cleanText(body.category_name, 80),
          markdown_type: markdownType,
          discount_bps: discountBps,
          promo_price_minor: promoPriceMinor,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          status,
          applied_count: 0,
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        await assertFashionResourceBranch(env.DB, 'fashion_markdown_schedules', businessId, schedule.id, branchId);
        if (schedule.collection_id) {
          const collection = await env.DB.prepare('SELECT id FROM fashion_collections WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, schedule.collection_id).first<{ id: string }>();
          if (!collection) throw new GuardError(404, 'COLLECTION_NOT_FOUND', 'Markdown collection not found in this branch.');
        }
        if (schedule.variant_id) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, schedule.variant_id).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Markdown variant not found in this branch.');
        }
        if (schedule.sku_id) {
          const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
            .bind(businessId, schedule.sku_id).first<{ id: string }>();
          if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Markdown SKU not found in this business.');
        }
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const nowIso = schedule.created_at!;
        const result = { ok: true, markdown: schedule };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO fashion_markdown_schedules (
              id, business_id, branch_id, rule_name, scope_type, sku_id, variant_id,
              collection_id, category_name, markdown_type, discount_bps, promo_price_minor,
              effective_from, effective_to, status, applied_count, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              rule_name = excluded.rule_name,
              markdown_type = excluded.markdown_type,
              discount_bps = excluded.discount_bps,
              promo_price_minor = excluded.promo_price_minor,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              status = excluded.status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            schedule.id,
            businessId,
            schedule.branch_id,
            schedule.rule_name,
            schedule.scope_type,
            schedule.sku_id ?? null,
            schedule.variant_id ?? null,
            schedule.collection_id ?? null,
            schedule.category_name ?? null,
            schedule.markdown_type,
            schedule.discount_bps,
            schedule.promo_price_minor ?? null,
            schedule.effective_from,
            schedule.effective_to ?? null,
            schedule.status,
            schedule.notes ?? null,
            schedule.created_by ?? null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_markdown_schedules',
            schedule.id,
            result,
            nowIso
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    router.post('/api/v2/apparel-fashion/markdowns/:id/apply', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);

        const scheduleRow = await env.DB.prepare(
          `SELECT * FROM fashion_markdown_schedules WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<FashionMarkdownScheduleRecord>();
        if (!scheduleRow) {
          throw new GuardError(404, 'MARKDOWN_NOT_FOUND', 'Markdown schedule not found.');
        }
        const branchScope = scheduleRow.branch_id === '*'
          ? resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true })
          : resolveBranchId(ctx, scheduleRow.branch_id);
        const branchId = branchScope === '__consolidated__' ? null : branchScope;
        requirePermission(ctx, 'sales.discount', branchId || undefined);
        const idempotencyKey = scopeFashionIdempotencyKey('markdown-apply', branchScope, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const asOfDate = cleanIsoDate(body.as_of_date, todayIsoDate());
        const variantsRes = await env.DB.prepare(
          `SELECT * FROM item_variants WHERE business_id = ? AND active = 1 ${branchId ? 'AND branch_id = ?' : ''} LIMIT 250`
        )
          .bind(...(branchId ? [businessId, branchId] : [businessId]))
          .all<Record<string, unknown>>();
        const skusRes = await env.DB.prepare(
          `SELECT id, category, sell_price_minor FROM vendor_skus WHERE business_id = ? AND deleted_at IS NULL LIMIT 250`
        )
          .bind(businessId)
          .all<{ id: string; category: string; sell_price_minor: number }>();

        const skuMap = new Map((skusRes.results || []).map((s) => [s.id, s]));
        const variants = (variantsRes.results || []).map(mapVariantStockRow);

        const stmts: D1Statement[] = [];
        const nowIso = new Date().toISOString();
        let updatedVariants = 0;

        for (const v of variants) {
          const sku = skuMap.get(v.sku_id);
          const baseMinor =
            v.price_override_minor !== null && v.price_override_minor !== undefined
              ? v.price_override_minor
              : Number(sku?.sell_price_minor || 0);
          if (baseMinor <= 0) continue;

          const resolved = resolveActiveMarkdownPriceMinor({
            base_price_minor: baseMinor,
            schedules: [{ ...scheduleRow, status: 'ACTIVE' }],
            sku_id: v.sku_id,
            variant_id: v.id,
            collection_id: v.collection_id,
            category_name: sku?.category || null,
            branch_id: v.branch_id,
            as_of_date: asOfDate,
          });
          if (!resolved.applied_schedule || resolved.discount_minor <= 0) continue;

          updatedVariants += 1;
          stmts.push(
            env.DB.prepare(
              `UPDATE item_variants SET price_override_minor = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?`
            ).bind(resolved.effective_price_minor, nowIso, v.id, businessId, v.branch_id)
          );
        }

        if (!branchId && scheduleRow.scope_type === 'SKU' && scheduleRow.sku_id) {
          const sku = skuMap.get(scheduleRow.sku_id);
          if (sku && sku.sell_price_minor > 0) {
            const resSku = resolveActiveMarkdownPriceMinor({
              base_price_minor: sku.sell_price_minor,
              schedules: [{ ...scheduleRow, status: 'ACTIVE' }],
              sku_id: sku.id,
              category_name: sku.category,
              as_of_date: asOfDate,
            });
            if (resSku.discount_minor > 0) {
              stmts.push(
                env.DB.prepare(
                  `UPDATE vendor_skus SET promo_price_minor = ?, promo_label = ?, updated_at = ? WHERE id = ? AND business_id = ?`
                ).bind(
                  resSku.effective_price_minor,
                  scheduleRow.rule_name,
                  nowIso,
                  sku.id,
                  businessId
                )
              );
            }
          }
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE fashion_markdown_schedules
             SET status = 'ACTIVE', applied_count = applied_count + ?, last_applied_at = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(Math.max(1, updatedVariants), nowIso, nowIso, scheduleRow.id, businessId, scheduleRow.branch_id)
        );

        const result = {
          ok: true,
          schedule_id: scheduleRow.id,
          updated_variants: updatedVariants,
          as_of_date: asOfDate,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_markdown_apply',
            scheduleRow.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 5. Upload Certificate / Authenticity / Valuation Document to R2
    router.post('/api/v2/apparel-fashion/documents/upload', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('documents-upload', branchId, requireIdempotencyKey(request, body));

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        let bytes: Uint8Array;
        let mimeType = 'application/octet-stream';
        if (typeof body.data_url === 'string' && body.data_url.trim()) {
          const m = body.data_url.trim().match(/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i);
          if (!m) {
            throw new GuardError(400, 'INVALID_DATA_URL', 'Invalid base64 data_url.');
          }
          mimeType = sanitizeMimeType(m[1]);
          bytes = base64ToBytes(m[2]);
        } else if (typeof body.content_base64 === 'string' && body.content_base64.trim()) {
          mimeType = sanitizeMimeType(body.mime_type || 'application/pdf');
          bytes = base64ToBytes(body.content_base64.trim());
        } else {
          throw new GuardError(400, 'MISSING_FILE', 'Provide data_url or content_base64.');
        }

        const storage = new WorkerStorageService(env);
        const stored = await storage.put({
          businessId,
          branchId,
          kind: 'uploaded_document',
          bytes,
          mimeType,
          uploadedBy: effectiveActorUid(ctx),
          linkedEntity: cleanText(body.linked_entity, 120) || 'fashion_certificate',
          filename: cleanText(body.filename, 100) || 'certificate',
        });
        const signed = await storage.createSignedUrl({
          baseUrl: new URL(request.url).origin,
          businessId,
          documentId: stored.document.id,
          expiresInSec: 3600,
        });

        const result = {
          ok: true,
          document: stored.document,
          signed_url: signed.url,
          storage_backend: stored.storage_backend,
        };
        await runBatches(env.DB, [
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_documents',
            stored.document.id,
            result,
            new Date().toISOString()
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 6. Material, Gemstone, Precious-Metal Weight & Certificate Specs
    router.post('/api/v2/apparel-fashion/specs', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('specs', branchId, requireIdempotencyKey(request, body));

        const skuId = cleanText(body.sku_id, 80);
        const materialType = cleanText(body.material_type, 80);
        if (!skuId || !materialType) {
          throw new GuardError(400, 'MISSING_SPEC_FIELDS', 'sku_id and material_type are required.');
        }

        const variantId = cleanText(body.variant_id, 80) || '__ALL__';
        const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId).first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Jewellery SKU not found in this business.');
        if (variantId !== '__ALL__') {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, variantId).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Jewellery variant not found in this branch.');
        }
        const requestedSpecId = cleanText(body.id, 80);
        const existingSpec = await env.DB.prepare(
          'SELECT id, branch_id FROM fashion_jewellery_specs WHERE business_id = ? AND sku_id = ? AND variant_id = ? LIMIT 1'
        ).bind(businessId, skuId, variantId).first<{ id: string; branch_id: string }>();
        if (existingSpec && existingSpec.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Jewellery specification is owned by another branch.');
        }
        if (existingSpec && requestedSpecId && requestedSpecId !== existingSpec.id) {
          throw new GuardError(409, 'SPEC_ID_CONFLICT', 'A specification already exists for this SKU/variant in the branch.');
        }
        const specId = requestedSpecId || existingSpec?.id || nextId('fspec');
        await assertFashionResourceBranch(env.DB, 'fashion_jewellery_specs', businessId, specId, branchId);
        await assertFashionDocumentReference(env.DB, businessId, branchId, body.certificate_doc_id, body.certificate_r2_key);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const appraisedMinor =
          body.appraised_value_minor !== undefined
            ? Math.max(0, cleanInt(body.appraised_value_minor, 0))
            : kesToMinorInt(cleanNum(body.appraised_value_kes, 0));

        const nowIso = new Date().toISOString();
        const spec: FashionJewellerySpecRecord = {
          id: specId,
          business_id: businessId,
          branch_id: branchId,
          sku_id: skuId,
          variant_id: variantId,
          material_type: materialType,
          metal_type: cleanText(body.metal_type, 60),
          metal_purity_karat: cleanText(body.metal_purity_karat, 32),
          precious_metal_weight_grams: Math.max(
            0,
            cleanNum(body.precious_metal_weight_grams, 0)
          ),
          gemstone_type: cleanText(body.gemstone_type, 60),
          gemstone_carat: Math.max(0, cleanNum(body.gemstone_carat, 0)),
          gemstone_cut_clarity: cleanText(body.gemstone_cut_clarity, 60),
          hallmark_no: cleanText(body.hallmark_no, 64),
          certificate_no: cleanText(body.certificate_no, 64),
          certificate_issuer: cleanText(body.certificate_issuer, 80),
          certificate_doc_id: cleanText(body.certificate_doc_id, 80),
          certificate_r2_key: cleanText(body.certificate_r2_key, 200),
          is_high_value: body.is_high_value === true || body.is_high_value === 1,
          appraised_value_minor: appraisedMinor,
          verification_status:
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, spec };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO fashion_jewellery_specs (
              id, business_id, branch_id, sku_id, variant_id, material_type,
              metal_type, metal_purity_karat, precious_metal_weight_grams,
              gemstone_type, gemstone_carat, gemstone_cut_clarity, hallmark_no,
              certificate_no, certificate_issuer, certificate_doc_id, certificate_r2_key,
              is_high_value, appraised_value_minor, verification_status, notes,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, sku_id, variant_id) DO UPDATE SET
              material_type = excluded.material_type,
              metal_type = excluded.metal_type,
              metal_purity_karat = excluded.metal_purity_karat,
              precious_metal_weight_grams = excluded.precious_metal_weight_grams,
              gemstone_type = excluded.gemstone_type,
              gemstone_carat = excluded.gemstone_carat,
              gemstone_cut_clarity = excluded.gemstone_cut_clarity,
              hallmark_no = excluded.hallmark_no,
              certificate_no = excluded.certificate_no,
              certificate_issuer = excluded.certificate_issuer,
              certificate_doc_id = COALESCE(excluded.certificate_doc_id, fashion_jewellery_specs.certificate_doc_id),
              certificate_r2_key = COALESCE(excluded.certificate_r2_key, fashion_jewellery_specs.certificate_r2_key),
              is_high_value = excluded.is_high_value,
              appraised_value_minor = excluded.appraised_value_minor,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            spec.id,
            businessId,
            branchId,
            spec.sku_id,
            spec.variant_id ?? '__ALL__',
            spec.material_type,
            spec.metal_type ?? null,
            spec.metal_purity_karat ?? null,
            spec.precious_metal_weight_grams,
            spec.gemstone_type ?? null,
            spec.gemstone_carat,
            spec.gemstone_cut_clarity ?? null,
            spec.hallmark_no ?? null,
            spec.certificate_no ?? null,
            spec.certificate_issuer ?? null,
            spec.certificate_doc_id ?? null,
            spec.certificate_r2_key ?? null,
            spec.is_high_value ? 1 : 0,
            spec.appraised_value_minor,
            spec.verification_status,
            spec.notes ?? null,
            spec.created_by ?? null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_jewellery_specs',
            spec.id,
            result,
            nowIso
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 7. Item-Level Insurance & Valuation Records
    router.post('/api/v2/apparel-fashion/valuations', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('valuations', branchId, requireIdempotencyKey(request, body));

        const skuId = cleanText(body.sku_id, 80);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }

        const valuationId = cleanText(body.id, 80) || nextId('fval');
        await assertFashionResourceBranch(env.DB, 'fashion_item_valuations', businessId, valuationId, branchId);
        const variantId = cleanText(body.variant_id, 80);
        const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId).first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Valuation SKU not found in this business.');
        if (variantId) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, variantId).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Valuation variant not found in this branch.');
        }
        await assertFashionDocumentReference(env.DB, businessId, branchId, body.valuation_doc_id, body.r2_key);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const appraisedMinor =
          body.appraised_value_minor !== undefined
            ? Math.max(0, cleanInt(body.appraised_value_minor, 0))
            : kesToMinorInt(cleanNum(body.appraised_value_kes, 0));
        const insuredMinor =
          body.insured_value_minor !== undefined
            ? Math.max(0, cleanInt(body.insured_value_minor, 0))
            : kesToMinorInt(cleanNum(body.insured_value_kes, 0));

        const nowIso = new Date().toISOString();
        const valuation: FashionItemValuationRecord = {
          id: valuationId,
          business_id: businessId,
          branch_id: branchId,
          sku_id: skuId,
          variant_id: variantId,
          serial_or_cert_no: cleanText(body.serial_or_cert_no, 64),
          valuation_date: cleanIsoDate(body.valuation_date, todayIsoDate()),
          appraiser_name: cleanText(body.appraiser_name, 80),
          appraised_value_minor: appraisedMinor,
          insured_value_minor: insuredMinor || appraisedMinor,
          insurer_name: cleanText(body.insurer_name, 80),
          policy_no: cleanText(body.policy_no, 64),
          policy_expiry_date: cleanText(body.policy_expiry_date, 16),
          valuation_doc_id: cleanText(body.valuation_doc_id, 80),
          r2_key: cleanText(body.r2_key, 200),
          verification_status:
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, valuation };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO fashion_item_valuations (
              id, business_id, branch_id, sku_id, variant_id, serial_or_cert_no,
              valuation_date, appraiser_name, appraised_value_minor, insured_value_minor,
              insurer_name, policy_no, policy_expiry_date, valuation_doc_id, r2_key,
              verification_status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              appraiser_name = excluded.appraiser_name,
              appraised_value_minor = excluded.appraised_value_minor,
              insured_value_minor = excluded.insured_value_minor,
              insurer_name = excluded.insurer_name,
              policy_no = excluded.policy_no,
              policy_expiry_date = excluded.policy_expiry_date,
              valuation_doc_id = COALESCE(excluded.valuation_doc_id, fashion_item_valuations.valuation_doc_id),
              r2_key = COALESCE(excluded.r2_key, fashion_item_valuations.r2_key),
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            valuation.id,
            businessId,
            branchId,
            valuation.sku_id,
            valuation.variant_id ?? null,
            valuation.serial_or_cert_no ?? null,
            valuation.valuation_date,
            valuation.appraiser_name ?? null,
            valuation.appraised_value_minor,
            valuation.insured_value_minor,
            valuation.insurer_name ?? null,
            valuation.policy_no ?? null,
            valuation.policy_expiry_date ?? null,
            valuation.valuation_doc_id ?? null,
            valuation.r2_key ?? null,
            valuation.verification_status,
            valuation.notes ?? null,
            valuation.created_by ?? null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_item_valuations',
            valuation.id,
            result,
            nowIso
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 8. Custom Orders with Measurements & Deposits
    router.post('/api/v2/apparel-fashion/custom-orders', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('custom-orders', branchId, requireIdempotencyKey(request, body));

        const customerName = cleanText(body.customer_name, 100);
        const pieceType = cleanText(body.garment_or_piece_type, 100);
        if (!customerName || !pieceType) {
          throw new GuardError(
            400,
            'MISSING_CUSTOM_ORDER_FIELDS',
            'customer_name and garment_or_piece_type are required.'
          );
        }

        const quotedTotalMinor =
          body.quoted_total_minor !== undefined
            ? Math.max(0, cleanInt(body.quoted_total_minor, 0))
            : kesToMinorInt(cleanNum(body.quoted_total_kes, 0));
        const depositPaidMinor =
          body.deposit_paid_minor !== undefined
            ? Math.max(0, cleanInt(body.deposit_paid_minor, 0))
            : kesToMinorInt(cleanNum(body.deposit_paid_kes, 0));
        const balanceDueMinor = Math.max(0, quotedTotalMinor - depositPaidMinor);
        const payMethod = VALID_PAY_METHOD.has(body.payment_method as FashionPaymentMethod)
          ? (body.payment_method as FashionPaymentMethod)
          : 'mpesa';
        const status: FashionCustomOrderStatus = VALID_CUSTOM_STATUS.has(
          body.status as FashionCustomOrderStatus
        )
          ? (body.status as FashionCustomOrderStatus)
          : depositPaidMinor > 0
            ? 'DEPOSIT_PAID'
            : 'QUOTED';

        const measurementsJson =
          body.measurements && typeof body.measurements === 'object'
            ? JSON.stringify(body.measurements)
            : cleanText(body.measurements_json, 2000) || '{}';

        const requestedId = cleanText(body.id, 80);
        const id = requestedId || nextId('fco');
        await assertFashionResourceBranch(env.DB, 'fashion_custom_orders', businessId, id, branchId);
        const skuId = cleanText(body.sku_id, 80);
        if (skuId) {
          const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
            .bind(businessId, skuId).first<{ id: string }>();
          if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Custom order SKU not found in this business.');
        }
        const collectionId = cleanText(body.collection_id, 80);
        if (collectionId) {
          const collection = await env.DB.prepare('SELECT id FROM fashion_collections WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, collectionId).first<{ id: string }>();
          if (!collection) throw new GuardError(404, 'COLLECTION_NOT_FOUND', 'Custom order collection not found in this branch.');
        }
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const existingId = await env.DB.prepare('SELECT id FROM fashion_custom_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, id).first<{ id: string }>();
        if (existingId) throw new GuardError(409, 'CUSTOM_ORDER_ID_CONFLICT', 'Custom order ID already exists in this branch.');
        const orderNo = cleanText(body.order_no, 36) || genDocNo('CUS');
        const existingByOrderNo = await env.DB.prepare(
          'SELECT id, branch_id FROM fashion_custom_orders WHERE business_id = ? AND order_no = ? LIMIT 1'
        ).bind(businessId, orderNo).first<{ id: string; branch_id: string }>();
        if (existingByOrderNo && existingByOrderNo.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Custom order number belongs to another branch.');
        }
        if (existingByOrderNo) {
          throw new GuardError(409, 'ORDER_NO_CONFLICT', 'Custom order number already exists in this branch.');
        }
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const legalEntityId = resolveLegalEntityId(ctx, branchId);

        const order: FashionCustomOrderRecord = {
          id,
          business_id: businessId,
          branch_id: branchId,
          order_no: orderNo,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 32),
          garment_or_piece_type: pieceType,
          sku_id: skuId,
          collection_id: collectionId,
          measurements_json: measurementsJson,
          design_specs: cleanText(body.design_specs, 300),
          fabric_or_metal_notes: cleanText(body.fabric_or_metal_notes, 200),
          quoted_total_minor: quotedTotalMinor,
          deposit_paid_minor: depositPaidMinor,
          balance_due_minor: balanceDueMinor,
          payment_method: payMethod,
          due_date: cleanText(body.due_date, 16),
          status,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [];
        if (depositPaidMinor > 0) {
          await ensureApparelCoaAccounts(env.DB, businessId);
          const journalInput = buildCustomOrderDepositJournal({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: todayIsoDate(),
            order,
            created_by: actorUid,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:dep`
          );
          order.deposit_journal_id = jRes.journal_id;
          stmts.push(...jRes.statements);
        }

        stmts.push(
          env.DB.prepare(
            `INSERT INTO fashion_custom_orders (
              id, business_id, branch_id, order_no, customer_name, customer_phone,
              garment_or_piece_type, sku_id, collection_id, measurements_json,
              design_specs, fabric_or_metal_notes, quoted_total_minor, deposit_paid_minor,
              balance_due_minor, payment_method, due_date, status, deposit_journal_id,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            order.id,
            businessId,
            branchId,
            order.order_no,
            order.customer_name,
            order.customer_phone ?? null,
            order.garment_or_piece_type,
            order.sku_id ?? null,
            order.collection_id ?? null,
            order.measurements_json,
            order.design_specs ?? null,
            order.fabric_or_metal_notes ?? null,
            order.quoted_total_minor,
            order.deposit_paid_minor,
            order.balance_due_minor,
            order.payment_method,
            order.due_date ?? null,
            order.status,
            order.deposit_journal_id ?? null,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );

        const result = { ok: true, custom_order: order };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_custom_orders',
            order.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    router.post('/api/v2/apparel-fashion/custom-orders/:id/settle', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);

        const existing = await env.DB.prepare(
          `SELECT * FROM fashion_custom_orders WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<FashionCustomOrderRecord>();
        if (!existing) {
          throw new GuardError(404, 'ORDER_NOT_FOUND', 'Custom order not found.');
        }
        const branchId = resolveBranchId(ctx, existing.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('custom-order-settle', branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const nextStatus = cleanText(body.status, 32) as FashionCustomOrderStatus | null;
        const payMethod = VALID_PAY_METHOD.has(body.payment_method as FashionPaymentMethod)
          ? (body.payment_method as FashionPaymentMethod)
          : existing.payment_method;
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const stmts: D1Statement[] = [];
        let completionJournalId = existing.completion_journal_id || null;

        if (!nextStatus || nextStatus === 'COMPLETED') {
          if (existing.status === 'COMPLETED') {
            return jsonResponse({ ok: true, custom_order: existing });
          }
          await ensureApparelCoaAccounts(env.DB, businessId);
          const journalInput = buildCustomOrderCompletionJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, existing.branch_id),
            branch_id: existing.branch_id,
            entry_date: todayIsoDate(),
            order: existing,
            final_payment_method: payMethod,
            created_by: actorUid,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:cmp`
          );
          completionJournalId = jRes.journal_id;
          stmts.push(...jRes.statements);
        }

        const finalStatus = nextStatus && VALID_CUSTOM_STATUS.has(nextStatus) ? nextStatus : 'COMPLETED';
        const balanceDue = finalStatus === 'COMPLETED' ? 0 : existing.balance_due_minor;

        stmts.push(
          env.DB.prepare(
            `UPDATE fashion_custom_orders
             SET status = ?, balance_due_minor = ?, completion_journal_id = COALESCE(?, completion_journal_id), updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(finalStatus, balanceDue, completionJournalId, nowIso, existing.id, businessId, branchId)
        );

        const updated: FashionCustomOrderRecord = {
          ...existing,
          status: finalStatus,
          balance_due_minor: balanceDue,
          completion_journal_id: completionJournalId,
          updated_at: nowIso,
        };
        const result = { ok: true, custom_order: updated };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_custom_order_settle',
            existing.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 9. Jewellery / Watch / Apparel Repair Services
    router.post('/api/v2/apparel-fashion/repairs', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('repairs', branchId, requireIdempotencyKey(request, body));

        const customerName = cleanText(body.customer_name, 100);
        const itemDescription = cleanText(body.item_description, 160);
        const serviceType = cleanText(body.service_type, 80) || 'Resize / Polish / Clasp Repair';
        if (!customerName || !itemDescription) {
          throw new GuardError(
            400,
            'MISSING_REPAIR_FIELDS',
            'customer_name and item_description are required.'
          );
        }

        const actorUid = effectiveActorUid(ctx);
        const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
        const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
        const isBranchRestricted = ctx.role === 'cashier' || (activeAssignments.length > 0 && !hasBroadScope);
        if (!isBranchRestricted) await ensureApparelPolicySeeds(env.DB, businessId, actorUid);
        const policyRows = (
          await env.DB.prepare(`SELECT * FROM fashion_policy_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 60`)
            .bind(businessId, branchId)
            .all<FashionPolicyRuleRecord>()
        ).results || [];
        const taxRule = resolveEffectiveFashionPolicy(policyRows, {
          branch_id: branchId,
          rule_key: 'REPAIR_TAX_RATE_BPS',
          as_of_date: todayIsoDate(),
        });

        const partsCostMinor =
          body.parts_cost_minor !== undefined
            ? Math.max(0, cleanInt(body.parts_cost_minor, 0))
            : kesToMinorInt(cleanNum(body.parts_cost_kes, 0));
        const labourChargeMinor =
          body.labour_charge_minor !== undefined
            ? Math.max(0, cleanInt(body.labour_charge_minor, 0))
            : kesToMinorInt(cleanNum(body.labour_charge_kes, 0));
        const baseChargeMinor = Math.max(
          0,
          cleanInt(body.total_charge_minor, partsCostMinor + labourChargeMinor)
        );
        const taxBps = Math.max(0, Number(taxRule?.value_int || 0));
        const taxMinor =
          body.tax_minor !== undefined
            ? Math.max(0, cleanInt(body.tax_minor, 0))
            : Math.round((baseChargeMinor * taxBps) / 10_000);
        const totalChargeMinor = baseChargeMinor + (body.tax_minor === undefined ? taxMinor : 0);
        const depositMinor =
          body.deposit_minor !== undefined
            ? Math.max(0, cleanInt(body.deposit_minor, 0))
            : kesToMinorInt(cleanNum(body.deposit_kes, 0));

        const status: FashionRepairStatus = VALID_REPAIR_STATUS.has(body.status as FashionRepairStatus)
          ? (body.status as FashionRepairStatus)
          : 'INTAKE';
        const payMethod = VALID_PAY_METHOD.has(body.payment_method as FashionPaymentMethod)
          ? (body.payment_method as FashionPaymentMethod)
          : 'mpesa';
        const id = cleanText(body.id, 80) || nextId('frep');
        await assertFashionResourceBranch(env.DB, 'fashion_repair_orders', businessId, id, branchId);
        const skuId = cleanText(body.sku_id, 80);
        if (skuId) {
          const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
            .bind(businessId, skuId).first<{ id: string }>();
          if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Repair SKU not found in this business.');
        }
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const existingRepairId = await env.DB.prepare('SELECT id FROM fashion_repair_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, id).first<{ id: string }>();
        if (existingRepairId) throw new GuardError(409, 'REPAIR_ID_CONFLICT', 'Repair ID already exists in this branch.');
        const repairNo = cleanText(body.repair_no, 36) || genDocNo('JRP');
        const existingRepairNo = await env.DB.prepare('SELECT id, branch_id FROM fashion_repair_orders WHERE business_id = ? AND repair_no = ? LIMIT 1')
          .bind(businessId, repairNo).first<{ id: string; branch_id: string }>();
        if (existingRepairNo && existingRepairNo.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Repair number belongs to another branch.');
        if (existingRepairNo) throw new GuardError(409, 'REPAIR_NO_CONFLICT', 'Repair number already exists in this branch.');
        const nowIso = new Date().toISOString();

        const repair: FashionRepairOrderRecord = {
          id,
          business_id: businessId,
          branch_id: branchId,
          repair_no: repairNo,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 32),
          item_description: itemDescription,
          sku_id: skuId,
          service_type: serviceType,
          metal_weight_in_grams: Math.max(0, cleanNum(body.metal_weight_in_grams, 0)),
          metal_weight_out_grams: Math.max(
            0,
            cleanNum(body.metal_weight_out_grams, cleanNum(body.metal_weight_in_grams, 0))
          ),
          fault_or_work_notes: cleanText(body.fault_or_work_notes, 240),
          parts_cost_minor: partsCostMinor,
          labour_charge_minor: labourChargeMinor,
          tax_minor: taxMinor,
          total_charge_minor: totalChargeMinor,
          deposit_minor: depositMinor,
          payment_method: payMethod,
          promised_date: cleanText(body.promised_date, 16),
          status,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [];
        if (repair.status === 'COMPLETED' && repair.total_charge_minor > 0) {
          await ensureApparelCoaAccounts(env.DB, businessId);
          const journalInput = buildFashionRepairJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            entry_date: todayIsoDate(),
            repair,
            created_by: actorUid,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:rep`
          );
          repair.journal_id = jRes.journal_id;
          stmts.push(...jRes.statements);
        }

        stmts.push(
          env.DB.prepare(
            `INSERT INTO fashion_repair_orders (
              id, business_id, branch_id, repair_no, customer_name, customer_phone,
              item_description, sku_id, service_type, metal_weight_in_grams, metal_weight_out_grams,
              fault_or_work_notes, parts_cost_minor, labour_charge_minor, tax_minor,
              total_charge_minor, deposit_minor, payment_method, promised_date, status,
              journal_id, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            repair.id,
            businessId,
            branchId,
            repair.repair_no,
            repair.customer_name,
            repair.customer_phone ?? null,
            repair.item_description,
            repair.sku_id ?? null,
            repair.service_type,
            repair.metal_weight_in_grams,
            repair.metal_weight_out_grams,
            repair.fault_or_work_notes ?? null,
            repair.parts_cost_minor,
            repair.labour_charge_minor,
            repair.tax_minor,
            repair.total_charge_minor,
            repair.deposit_minor,
            repair.payment_method,
            repair.promised_date ?? null,
            repair.status,
            repair.journal_id ?? null,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );

        const result = { ok: true, repair };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_repair_orders',
            repair.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    router.post('/api/v2/apparel-fashion/repairs/:id/complete', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);

        const existing = await env.DB.prepare(
          `SELECT * FROM fashion_repair_orders WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<FashionRepairOrderRecord>();
        if (!existing) {
          throw new GuardError(404, 'REPAIR_NOT_FOUND', 'Repair order not found.');
        }
        const branchId = resolveBranchId(ctx, existing.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('repair-complete', branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const weightOut =
          body.metal_weight_out_grams !== undefined
            ? Math.max(0, cleanNum(body.metal_weight_out_grams, existing.metal_weight_out_grams))
            : existing.metal_weight_out_grams;
        const payMethod = VALID_PAY_METHOD.has(body.payment_method as FashionPaymentMethod)
          ? (body.payment_method as FashionPaymentMethod)
          : existing.payment_method;
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const stmts: D1Statement[] = [];
        let journalId = existing.journal_id || null;

        if (existing.status !== 'COMPLETED' && existing.total_charge_minor > 0) {
          await ensureApparelCoaAccounts(env.DB, businessId);
          const journalInput = buildFashionRepairJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, existing.branch_id),
            branch_id: existing.branch_id,
            entry_date: todayIsoDate(),
            repair: { ...existing, payment_method: payMethod },
            created_by: actorUid,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:repcmp`
          );
          journalId = jRes.journal_id;
          stmts.push(...jRes.statements);
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE fashion_repair_orders
             SET status = 'COMPLETED', metal_weight_out_grams = ?, payment_method = ?,
                 journal_id = COALESCE(?, journal_id), updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(weightOut, payMethod, journalId, nowIso, existing.id, businessId, branchId)
        );

        const updated: FashionRepairOrderRecord = {
          ...existing,
          status: 'COMPLETED',
          metal_weight_out_grams: weightOut,
          payment_method: payMethod,
          journal_id: journalId,
          updated_at: nowIso,
        };
        const result = { ok: true, repair: updated };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_repair_complete',
            existing.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 10. Customer Reservations / Layaway Holds
    router.post('/api/v2/apparel-fashion/reservations', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('reservations', branchId, requireIdempotencyKey(request, body));

        const customerName = cleanText(body.customer_name, 100);
        const skuId = cleanText(body.sku_id, 80);
        const itemName = cleanText(body.item_name, 140) || skuId || '';
        if (!customerName || !skuId) {
          throw new GuardError(
            400,
            'MISSING_RESERVATION_FIELDS',
            'customer_name and sku_id are required.'
          );
        }

        const qty = Math.max(0.01, cleanNum(body.qty, 1));
        const reservedPriceMinor =
          body.reserved_price_minor !== undefined
            ? Math.max(0, cleanInt(body.reserved_price_minor, 0))
            : kesToMinorInt(cleanNum(body.reserved_price_kes, 0));
        const depositMinor =
          body.deposit_minor !== undefined
            ? Math.max(0, cleanInt(body.deposit_minor, 0))
            : kesToMinorInt(cleanNum(body.deposit_kes, 0));
        const payMethod = VALID_PAY_METHOD.has(body.payment_method as FashionPaymentMethod)
          ? (body.payment_method as FashionPaymentMethod)
          : 'mpesa';
        const defaultExpiry = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
        const expiresAt = cleanIsoDate(body.expires_at, defaultExpiry);
        const variantId = cleanText(body.variant_id, 80);
        const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId).first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Reservation SKU not found in this business.');
        if (variantId) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, skuId, variantId).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Reservation variant not found in this branch or SKU.');
        }
        const reservationId = cleanText(body.id, 80) || nextId('fres');
        await assertFashionResourceBranch(env.DB, 'fashion_reservations', businessId, reservationId, branchId);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const existingReservationId = await env.DB.prepare('SELECT id FROM fashion_reservations WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, reservationId).first<{ id: string }>();
        if (existingReservationId) throw new GuardError(409, 'RESERVATION_ID_CONFLICT', 'Reservation ID already exists in this branch.');
        const reservationNo = cleanText(body.reservation_no, 36) || genDocNo('HLD');
        const existingNo = await env.DB.prepare('SELECT id, branch_id FROM fashion_reservations WHERE business_id = ? AND reservation_no = ? LIMIT 1')
          .bind(businessId, reservationNo).first<{ id: string; branch_id: string }>();
        if (existingNo && existingNo.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Reservation number belongs to another branch.');
        if (existingNo) throw new GuardError(409, 'RESERVATION_NO_CONFLICT', 'Reservation number already exists in this branch.');
        const actorUid = effectiveActorUid(ctx);
        const nowIso = new Date().toISOString();

        const reservation: FashionReservationRecord = {
          id: reservationId,
          business_id: businessId,
          branch_id: branchId,
          reservation_no: reservationNo,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 32),
          sku_id: skuId,
          variant_id: variantId,
          item_name: itemName,
          qty,
          reserved_price_minor: reservedPriceMinor,
          deposit_minor: depositMinor,
          payment_method: payMethod,
          expires_at: expiresAt,
          status: 'ACTIVE',
          notes: cleanText(body.notes, 200),
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [];
        if (depositMinor > 0) {
          await ensureApparelCoaAccounts(env.DB, businessId);
          const journalInput = buildReservationDepositJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            entry_date: todayIsoDate(),
            reservation,
            created_by: actorUid,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:resv`
          );
          reservation.journal_id = jRes.journal_id;
          stmts.push(...jRes.statements);
        }

        if (variantId) {
          stmts.push(
            env.DB.prepare(
              `UPDATE item_variants SET reserved_qty = reserved_qty + ?, updated_at = ?
               WHERE id = ? AND business_id = ? AND branch_id = ? AND sku_id = ?`
            ).bind(qty, nowIso, variantId, businessId, branchId, skuId)
          );
        }

        stmts.push(
          env.DB.prepare(
            `INSERT INTO fashion_reservations (
              id, business_id, branch_id, reservation_no, customer_name, customer_phone,
              sku_id, variant_id, item_name, qty, reserved_price_minor, deposit_minor,
              payment_method, expires_at, status, notes, journal_id, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
          ).bind(
            reservation.id,
            businessId,
            branchId,
            reservation.reservation_no,
            reservation.customer_name,
            reservation.customer_phone ?? null,
            reservation.sku_id,
            reservation.variant_id ?? null,
            reservation.item_name,
            reservation.qty,
            reservation.reserved_price_minor,
            reservation.deposit_minor,
            reservation.payment_method,
            reservation.expires_at,
            reservation.notes ?? null,
            reservation.journal_id ?? null,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );

        const result = { ok: true, reservation };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_reservations',
            reservation.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    router.post('/api/v2/apparel-fashion/reservations/:id/status', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);

        const existing = await env.DB.prepare(
          `SELECT * FROM fashion_reservations WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<FashionReservationRecord>();
        if (!existing) {
          throw new GuardError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
        }
        const branchId = resolveBranchId(ctx, existing.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        if (existing.variant_id) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, existing.sku_id, existing.variant_id).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Reservation variant no longer belongs to this branch.');
        }
        const idempotencyKey = scopeFashionIdempotencyKey('reservation-status', branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);

        const nextStatus = cleanText(body.status, 24) as FashionReservationStatus;
        if (!VALID_RES_STATUS.has(nextStatus)) {
          throw new GuardError(400, 'INVALID_STATUS', 'Invalid reservation status.');
        }

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        if (existing.status === 'ACTIVE' && nextStatus !== 'ACTIVE' && existing.variant_id) {
          stmts.push(
            env.DB.prepare(
              `UPDATE item_variants SET reserved_qty = MAX(0, reserved_qty - ?), updated_at = ?
               WHERE id = ? AND business_id = ? AND branch_id = ? AND sku_id = ?`
            ).bind(existing.qty, nowIso, existing.variant_id, businessId, branchId, existing.sku_id)
          );
        }
        stmts.push(
          env.DB.prepare(
            `UPDATE fashion_reservations SET status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(nextStatus, nowIso, existing.id, businessId, branchId)
        );

        const result = { ok: true, reservation: { ...existing, status: nextStatus, updated_at: nowIso } };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_reservation_status',
            existing.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 11. High-Value Stock Adjustments (Approval-Gated)
    router.post('/api/v2/apparel-fashion/stock-adjustments', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('stock-adjustments', branchId, requireIdempotencyKey(request, body));

        const skuId = cleanText(body.sku_id, 80);
        const itemName = cleanText(body.item_name, 140) || skuId || '';
        const qtyDelta = cleanNum(body.qty_delta, 0);
        if (!skuId || qtyDelta === 0) {
          throw new GuardError(
            400,
            'INVALID_ADJUSTMENT',
            'sku_id and non-zero qty_delta are required.'
          );
        }

        const sku = await env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId).first<{ id: string }>();
        if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Adjustment SKU not found in this business.');
        const variantId = cleanText(body.variant_id, 80);
        if (variantId) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, skuId, variantId).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Adjustment variant not found in this branch or SKU.');
        }
        const adjustmentId = cleanText(body.id, 80) || nextId('fadj');
        await assertFashionResourceBranch(env.DB, 'fashion_stock_adjustments', businessId, adjustmentId, branchId);
        const actorUid = effectiveActorUid(ctx);
        const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
        const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
        const isBranchRestricted = ctx.role === 'cashier' || (activeAssignments.length > 0 && !hasBroadScope);
        if (!isBranchRestricted) await ensureApparelPolicySeeds(env.DB, businessId, actorUid);

        const [policyRes, specRow] = await Promise.all([
          env.DB.prepare(`SELECT * FROM fashion_policy_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 60`)
            .bind(businessId, branchId)
            .all<FashionPolicyRuleRecord>(),
          env.DB.prepare(
            `SELECT is_high_value, appraised_value_minor FROM fashion_jewellery_specs WHERE business_id = ? AND branch_id = ? AND sku_id = ? LIMIT 1`
          )
            .bind(businessId, branchId, skuId)
            .first<{ is_high_value: number; appraised_value_minor: number }>()
            .catch(() => null),
        ]);

        const thresholdRule = resolveEffectiveFashionPolicy(policyRes.results || [], {
          branch_id: branchId,
          rule_key: 'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR',
          as_of_date: todayIsoDate(),
        });
        const thresholdMinor = Number(thresholdRule?.value_int ?? 2_500_000);
        const unitValueMinor =
          body.unit_value_minor !== undefined
            ? Math.max(0, cleanInt(body.unit_value_minor, 0))
            : body.unit_value_kes !== undefined
              ? kesToMinorInt(cleanNum(body.unit_value_kes, 0))
              : Number(specRow?.appraised_value_minor || 0);

        const control = evaluateHighValueAdjustmentControl({
          qty_delta: qtyDelta,
          unit_value_minor: unitValueMinor,
          is_high_value_spec: Number(specRow?.is_high_value || 0) === 1,
          threshold_minor: thresholdMinor,
        });

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const existingAdjustmentId = await env.DB.prepare('SELECT id FROM fashion_stock_adjustments WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, adjustmentId).first<{ id: string }>();
        if (existingAdjustmentId) throw new GuardError(409, 'ADJUSTMENT_ID_CONFLICT', 'Adjustment ID already exists in this branch.');
        const nowIso = new Date().toISOString();
        const adjustment: FashionStockAdjustmentRecord = {
          id: adjustmentId,
          business_id: businessId,
          branch_id: branchId,
          adjustment_no: genDocNo('ADJ'),
          sku_id: skuId,
          variant_id: variantId,
          item_name: itemName,
          qty_delta: qtyDelta,
          unit_value_minor: unitValueMinor,
          total_value_minor: control.total_value_minor,
          reason_code: cleanText(body.reason_code, 48) || 'PHYSICAL_COUNT',
          notes: cleanText(body.notes, 240) || control.reason,
          requires_approval: control.requires_approval,
          status: control.initial_status,
          requested_by: actorUid,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [];
        if (adjustment.status === 'APPLIED') {
          if (variantId) {
            stmts.push(
              env.DB.prepare(
                `UPDATE item_variants SET stock_qty = MAX(0, stock_qty + ?), updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ? AND sku_id = ?`
              ).bind(qtyDelta, nowIso, variantId, businessId, branchId, skuId)
            );
          }
          stmts.push(
            env.DB.prepare(
              `UPDATE vendor_stock_levels SET qty = MAX(0, qty + ?), rev = rev + 1, updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ?`
            ).bind(qtyDelta, nowIso, businessId, skuId, branchId)
          );
          const jInput = buildFashionStockAdjustmentJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            entry_date: todayIsoDate(),
            adjustment,
            created_by: actorUid,
          });
          if (jInput) {
            await ensureApparelCoaAccounts(env.DB, businessId);
            const jRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              jInput,
              `${idempotencyKey}:adj`
            );
            adjustment.journal_id = jRes.journal_id;
            stmts.push(...jRes.statements);
          }
        }

        stmts.push(
          env.DB.prepare(
            `INSERT INTO fashion_stock_adjustments (
              id, business_id, branch_id, adjustment_no, sku_id, variant_id, item_name,
              qty_delta, unit_value_minor, total_value_minor, reason_code, notes,
              requires_approval, status, requested_by, journal_id, idempotency_key,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            adjustment.id,
            businessId,
            branchId,
            adjustment.adjustment_no,
            adjustment.sku_id,
            adjustment.variant_id ?? null,
            adjustment.item_name,
            adjustment.qty_delta,
            adjustment.unit_value_minor,
            adjustment.total_value_minor,
            adjustment.reason_code,
            adjustment.notes ?? null,
            adjustment.requires_approval ? 1 : 0,
            adjustment.status,
            adjustment.requested_by,
            adjustment.journal_id ?? null,
            idempotencyKey,
            nowIso,
            nowIso
          )
        );

        const result = { ok: true, adjustment, control_reason: control.reason };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_stock_adjustments',
            adjustment.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    router.post('/api/v2/apparel-fashion/stock-adjustments/:id/decide', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);

        const existingRow = await env.DB.prepare(
          `SELECT * FROM fashion_stock_adjustments WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<Record<string, unknown>>();
        if (!existingRow) {
          throw new GuardError(404, 'ADJUSTMENT_NOT_FOUND', 'Stock adjustment not found.');
        }

        const existing = mapAdjustmentRow(existingRow);
        const branchId = resolveBranchId(ctx, existing.branch_id);
        requirePermission(ctx, 'purchases.approve', branchId);
        if (existing.variant_id) {
          const variant = await env.DB.prepare('SELECT id FROM item_variants WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, existing.sku_id, existing.variant_id).first<{ id: string }>();
          if (!variant) throw new GuardError(404, 'VARIANT_NOT_FOUND', 'Adjustment variant no longer belongs to this branch.');
        }
        const idempotencyKey = scopeFashionIdempotencyKey('stock-adjustment-decide', branchId, rawIdempotencyKey);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const actorUid = effectiveActorUid(ctx);
        assertCanDecideStockAdjustment({ adjustment: existing, approver_uid: actorUid });

        const decision = String(body.decision || '').trim().toUpperCase();
        if (decision !== 'APPROVE' && decision !== 'REJECT') {
          throw new GuardError(400, 'INVALID_DECISION', 'decision must be APPROVE or REJECT.');
        }

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        let finalStatus: FashionStockAdjustmentRecord['status'] =
          decision === 'APPROVE' ? 'APPLIED' : 'REJECTED';
        let journalId = existing.journal_id || null;
        const rejectionReason = cleanText(body.rejection_reason, 200);

        if (decision === 'APPROVE') {
          if (existing.variant_id) {
            stmts.push(
              env.DB.prepare(
                `UPDATE item_variants SET stock_qty = MAX(0, stock_qty + ?), updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ? AND sku_id = ?`
              ).bind(existing.qty_delta, nowIso, existing.variant_id, businessId, branchId, existing.sku_id)
            );
          }
          stmts.push(
            env.DB.prepare(
              `UPDATE vendor_stock_levels SET qty = MAX(0, qty + ?), rev = rev + 1, updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ?`
            ).bind(existing.qty_delta, nowIso, businessId, existing.sku_id, existing.branch_id)
          );
          const jInput = buildFashionStockAdjustmentJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, existing.branch_id),
            branch_id: existing.branch_id,
            entry_date: todayIsoDate(),
            adjustment: existing,
            created_by: actorUid,
          });
          if (jInput) {
            await ensureApparelCoaAccounts(env.DB, businessId);
            const jRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              jInput,
              `${idempotencyKey}:adj_app`
            );
            journalId = jRes.journal_id;
            stmts.push(...jRes.statements);
          }
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE fashion_stock_adjustments
             SET status = ?, approved_by = ?, decided_at = ?, rejection_reason = ?,
                 journal_id = COALESCE(?, journal_id), updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(
            finalStatus,
            actorUid,
            nowIso,
            rejectionReason,
            journalId,
            nowIso,
            existing.id,
            businessId,
            branchId
          )
        );

        const updated: FashionStockAdjustmentRecord = {
          ...existing,
          status: finalStatus,
          approved_by: actorUid,
          decided_at: nowIso,
          rejection_reason: rejectionReason,
          journal_id: journalId,
          updated_at: nowIso,
        };
        const result = { ok: true, adjustment: updated };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_stock_adjustment_decide',
            existing.id,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 12. Verify / Update Effective-Dated Policy Rules
    router.post('/api/v2/apparel-fashion/policies', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'branches.manage', branchId);
        const idempotencyKey = scopeFashionIdempotencyKey('policies', branchId, requireIdempotencyKey(request, body));

        const ruleKey = String(body.rule_key || '').trim() as FashionPolicyRuleKey;
        if (!VALID_POLICY_KEY.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported fashion policy rule_key.');
        }

        const policyId = cleanText(body.id, 80) || nextId('fpr');
        await assertFashionResourceBranch(env.DB, 'fashion_policy_rules', businessId, policyId, branchId);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay);
        const nowIso = new Date().toISOString();
        const rule: FashionPolicyRuleRecord = {
          id: policyId,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: Math.max(0, cleanInt(body.value_int, 0)),
          value_text: cleanText(body.value_text, 120),
          unit: cleanText(body.unit, 24) || 'minor',
          effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
          effective_to: cleanText(body.effective_to, 16),
          verification_status:
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const result = { ok: true, policy: rule };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO fashion_policy_rules (
              id, business_id, branch_id, rule_key, value_int, value_text, unit,
              effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              value_int = excluded.value_int,
              value_text = excluded.value_text,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            rule.id,
            businessId,
            branchId,
            rule.rule_key,
            rule.value_int,
            rule.value_text ?? null,
            rule.unit,
            rule.effective_from,
            rule.effective_to ?? null,
            rule.verification_status,
            rule.notes ?? null,
            rule.created_by ?? null,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fashion_policy_rules',
            rule.id,
            result,
            nowIso
          ),
        ]);
        return jsonResponse(result, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });
  },
};
