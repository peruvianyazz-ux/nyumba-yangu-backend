import {
  JournalPostingError,
  OWNER_CAPITAL_CODE,
  PURCHASE_PRICE_VARIANCE_CODE,
  GOODS_IN_TRANSIT_CODE,
  CONSIGNMENT_OUT_ASSET_CODE,
  CONSIGNOR_PAYABLE_CODE,
  LANDED_COST_CLEARING_CODE,
  INVENTORY_GAIN_RECOVERY_CODE,
  INVENTORY_WRITEDOWN_EXPENSE_CODE,
  INVENTORY_IMPAIRMENT_EXPENSE_CODE,
} from '../../../src/shared/accounting/posting.ts';
import {
  allocateLandedCosts,
  applyImpairmentToState,
  applyLandedAddonToValuationState,
  applyNrvWriteDownToState,
  applyReceiptToValuationState,
  applyIssueToValuationState,
  applyStockAdjustmentToState,
  buildConsignmentInSaleJournalInput,
  buildConsignmentOutDispatchJournalInput,
  buildConsignmentOutReturnJournalInput,
  buildConsignmentOutSaleJournalInput,
  buildGoodsInTransitDispatchJournalInput,
  buildGoodsInTransitReceiveJournalInput,
  buildValuationPolicyChange,
  createEmptySkuValuationState,
  InventoryValuationError,
  isValidValuationMethod,
  resolveEffectiveStandardCost,
  resolveEffectiveValuationPolicy,
  type InventoryCostLayer,
  type InventoryPolicyAuditRecord,
  type InventoryValuationMethod,
  type InventoryValuationPolicyRecord,
  type LandedCostBasis,
  type LandedCostLineInput,
  type SkuValuationState,
  type StandardCostRuleRecord,
  type StockAdjustmentReasonCode,
} from '../../../src/shared/inventory/valuation.ts';
import type { ErpCurrencyCode } from '../../../src/shared/types.ts';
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
import { postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1, enforceRules } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';
import { enqueueAnalyticsAggregateJob } from '../analytics/aggregateJob.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const IDEMPOTENCY_TTL_SEC = 86_400;
const MAX_D1_BATCH = 100;

function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function cleanText(val: unknown, maxLen = 140): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanIntMinor(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

function resolveLegalEntityId(ctx: BusinessContext, branchId: string): string {
  return ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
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

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  return typeof body.idempotency_key === 'string'
    ? body.idempotency_key.trim().slice(0, 128)
    : '';
}

function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const key = extractIdempotencyKey(request, body);
  if (!key) {
    throw new GuardError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency-Key is required.'
    );
  }
  return key;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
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

function buildIdempotencyStatement(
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

async function runBatches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const stmt of chunk) {
        await stmt.run();
      }
    }
  }
}

function rethrowDomainOrGuard(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof InventoryValuationError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (err instanceof JournalPostingError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

interface LoadedSkuValuationContext {
  state: SkuValuationState;
  prevLayers: InventoryCostLayer[];
  policyResolution: ReturnType<typeof resolveEffectiveValuationPolicy>;
  standardCostRule: StandardCostRuleRecord | null;
}

async function loadSkuValuationState(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuId: string;
    categoryOverride?: string | null;
    asOfDate: string;
  }
): Promise<LoadedSkuValuationContext> {
  const [skuRow, stockRow, policyRes, stdRes, layersRes, maxSeqRow] =
    await Promise.all([
      db
        .prepare(
          'SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1'
        )
        .bind(opts.businessId, opts.skuId)
        .first<{ id: string; category: string; cost_price_minor: number }>()
        .catch(() => null),
      db
        .prepare(
          'SELECT qty, reorder_level FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? LIMIT 1'
        )
        .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
        .first<{ qty: number; reorder_level: number }>()
        .catch(() => null),
      db
        .prepare(
          `SELECT id, business_id, category, method, effective_from, effective_to,
                  verification_status, reason, created_by, created_at, updated_at
           FROM inventory_valuation_policies
           WHERE business_id = ?
           ORDER BY effective_from DESC, updated_at DESC
           LIMIT 100`
        )
        .bind(opts.businessId)
        .all<InventoryValuationPolicyRecord>(),
      db
        .prepare(
          `SELECT id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
                  verification_status, reason, created_by, created_at
           FROM inventory_standard_costs
           WHERE business_id = ? AND sku_id = ?
           ORDER BY effective_from DESC
           LIMIT 50`
        )
        .bind(opts.businessId, opts.skuId)
        .all<StandardCostRuleRecord>(),
      db
        .prepare(
          `SELECT id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
                  lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
                  seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
                  remaining_value_minor, status, created_at, updated_at
           FROM inventory_cost_layers
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND status != 'EXHAUSTED'
           ORDER BY receipt_date ASC, seq ASC
           LIMIT 500`
        )
        .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
        .all<InventoryCostLayer>(),
      db
        .prepare(
          `SELECT COALESCE(MAX(seq), 0) AS max_seq
           FROM inventory_cost_layers
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
        )
        .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
        .first<{ max_seq: number }>()
        .catch(() => ({ max_seq: 0 })),
    ]);

  if (!skuRow) {
    throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
  }

  const category =
    cleanText(opts.categoryOverride, 64) ||
    cleanText(skuRow.category, 64) ||
    'General';

  const policyResolution = resolveEffectiveValuationPolicy(
    policyRes.results || [],
    {
      business_id: opts.businessId,
      category,
      as_of_date: opts.asOfDate,
    }
  );
  const standardCostRule = resolveEffectiveStandardCost(stdRes.results || [], {
    business_id: opts.businessId,
    sku_id: opts.skuId,
    as_of_date: opts.asOfDate,
  });

  const baseState = createEmptySkuValuationState({
    business_id: opts.businessId,
    branch_id: opts.branchId,
    warehouse_id: opts.warehouseId,
    sku_id: opts.skuId,
    category,
    method: policyResolution.method,
    standard_cost_minor: standardCostRule
      ? Number(standardCostRule.standard_cost_minor)
      : null,
  });

  const activeLayers = (layersRes.results || []).map((l) => ({
    ...l,
    seq: Number(l.seq || 1),
    unit_cost_minor: Number(l.unit_cost_minor || 0),
    landed_addon_minor: Number(l.landed_addon_minor || 0),
    original_qty: Number(l.original_qty || 0),
    remaining_qty: Number(l.remaining_qty || 0),
    remaining_value_minor: Number(l.remaining_value_minor || 0),
  }));

  baseState.next_seq = Number(maxSeqRow?.max_seq || 0) + 1;

  if (activeLayers.length > 0) {
    baseState.layers = activeLayers.map((l) => ({ ...l }));
    baseState.qty_on_hand = activeLayers.reduce(
      (s, l) => s + Number(l.remaining_qty || 0),
      0
    );
    baseState.total_value_minor = activeLayers.reduce(
      (s, l) => s + Number(l.remaining_value_minor || 0),
      0
    );
    baseState.avg_unit_cost_minor =
      baseState.method === 'STANDARD_COST' && baseState.standard_cost_minor !== null
        ? baseState.standard_cost_minor
        : baseState.qty_on_hand > 0
          ? Math.round(baseState.total_value_minor / baseState.qty_on_hand)
          : 0;
  } else if (stockRow && Number(stockRow.qty || 0) > 0) {
    // Legacy vendor_stock_levels stock before first layer migration
    const legacyQty = Number(stockRow.qty);
    const legacyUnitCost =
      baseState.method === 'STANDARD_COST' && baseState.standard_cost_minor !== null
        ? baseState.standard_cost_minor
        : Math.max(0, Number(skuRow?.cost_price_minor || 0));
    baseState.qty_on_hand = legacyQty;
    baseState.avg_unit_cost_minor = legacyUnitCost;
    baseState.total_value_minor = Math.round(legacyQty * legacyUnitCost);
  }

  return {
    state: baseState,
    prevLayers: activeLayers,
    policyResolution,
    standardCostRule,
  };
}


async function loadSkuValuationStates(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuIds: string[];
    asOfDate: string;
  }
): Promise<Map<string, LoadedSkuValuationContext>> {
  const skuIds = [...new Set(opts.skuIds.map((id) => id.trim()).filter(Boolean))];
  const loadedBySku = new Map<string, LoadedSkuValuationContext>();
  if (skuIds.length === 0) return loadedBySku;

  // Landed-cost allocations are capped at 50 lines. Keep this helper bounded
  // for future callers as well, without exceeding D1's 100 bind parameters.
  const chunks: string[][] = [];
  for (let i = 0; i < skuIds.length; i += 80) chunks.push(skuIds.slice(i, i + 80));

  const [policyRes, skuResults, stockResults, standardResults, layerResults, maxSeqResults] =
    await Promise.all([
      db
        .prepare(
          `SELECT id, business_id, category, method, effective_from, effective_to,
                  verification_status, reason, created_by, created_at, updated_at
           FROM inventory_valuation_policies
           WHERE business_id = ?
           ORDER BY effective_from DESC, updated_at DESC
           LIMIT 100`
        )
        .bind(opts.businessId)
        .all<InventoryValuationPolicyRecord>(),
      Promise.all(chunks.map((chunk) =>
        db.prepare(
          `SELECT id, category, cost_price_minor
           FROM vendor_skus
           WHERE business_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(opts.businessId, ...chunk)
          .all<{ id: string; category: string; cost_price_minor: number }>()
          .catch(() => ({ results: [] as Array<{ id: string; category: string; cost_price_minor: number }> }))
      )),
      Promise.all(chunks.map((chunk) =>
        db.prepare(
          `SELECT sku_id, qty, reorder_level
           FROM vendor_stock_levels
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             AND sku_id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(opts.businessId, opts.branchId, opts.warehouseId, ...chunk)
          .all<{ sku_id: string; qty: number; reorder_level: number }>()
          .catch(() => ({ results: [] as Array<{ sku_id: string; qty: number; reorder_level: number }> }))
      )),
      Promise.all(chunks.map((chunk) =>
        db.prepare(
          `SELECT id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
                  verification_status, reason, created_by, created_at
           FROM (
             SELECT id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
                    verification_status, reason, created_by, created_at,
                    ROW_NUMBER() OVER (PARTITION BY sku_id ORDER BY effective_from DESC) AS sku_row_no
             FROM inventory_standard_costs
             WHERE business_id = ? AND sku_id IN (${chunk.map(() => '?').join(', ')})
           )
           WHERE sku_row_no <= 50
           ORDER BY sku_id, effective_from DESC`
        ).bind(opts.businessId, ...chunk)
          .all<StandardCostRuleRecord>()
      )),
      Promise.all(chunks.map((chunk) =>
        db.prepare(
          `SELECT id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
                  lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
                  seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
                  remaining_value_minor, status, created_at, updated_at
           FROM (
             SELECT id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
                    lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
                    seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
                    remaining_value_minor, status, created_at, updated_at,
                    ROW_NUMBER() OVER (PARTITION BY sku_id ORDER BY receipt_date ASC, seq ASC) AS sku_row_no
             FROM inventory_cost_layers
             WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
               AND status != 'EXHAUSTED' AND sku_id IN (${chunk.map(() => '?').join(', ')})
           )
           WHERE sku_row_no <= 500
           ORDER BY sku_id, receipt_date ASC, seq ASC`
        ).bind(opts.businessId, opts.branchId, opts.warehouseId, ...chunk)
          .all<InventoryCostLayer>()
      )),
      Promise.all(chunks.map((chunk) =>
        db.prepare(
          `SELECT sku_id, COALESCE(MAX(seq), 0) AS max_seq
           FROM inventory_cost_layers
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             AND sku_id IN (${chunk.map(() => '?').join(', ')})
           GROUP BY sku_id`
        ).bind(opts.businessId, opts.branchId, opts.warehouseId, ...chunk)
          .all<{ sku_id: string; max_seq: number }>()
          .catch(() => ({ results: [] as Array<{ sku_id: string; max_seq: number }> }))
      )),
    ]);

  const skuById = new Map(skuResults.flatMap((result) => result.results || []).map((row) => [row.id, row]));
  const stockBySku = new Map(stockResults.flatMap((result) => result.results || []).map((row) => [row.sku_id, row]));
  const standardBySku = new Map<string, StandardCostRuleRecord[]>();
  for (const row of standardResults.flatMap((result) => result.results || [])) {
    const rows = standardBySku.get(row.sku_id) || [];
    rows.push(row);
    standardBySku.set(row.sku_id, rows);
  }
  const layersBySku = new Map<string, InventoryCostLayer[]>();
  for (const row of layerResults.flatMap((result) => result.results || [])) {
    const rows = layersBySku.get(row.sku_id) || [];
    rows.push(row);
    layersBySku.set(row.sku_id, rows);
  }
  const maxSeqBySku = new Map(
    maxSeqResults.flatMap((result) => result.results || []).map((row) => [row.sku_id, row.max_seq])
  );

  for (const skuId of skuIds) {
    const skuRow = skuById.get(skuId);
    if (!skuRow) {
      throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
    }

    const category = cleanText(skuRow.category, 64) || 'General';
    const policyResolution = resolveEffectiveValuationPolicy(policyRes.results || [], {
      business_id: opts.businessId,
      category,
      as_of_date: opts.asOfDate,
    });
    const standardCostRule = resolveEffectiveStandardCost(standardBySku.get(skuId) || [], {
      business_id: opts.businessId,
      sku_id: skuId,
      as_of_date: opts.asOfDate,
    });
    const baseState = createEmptySkuValuationState({
      business_id: opts.businessId,
      branch_id: opts.branchId,
      warehouse_id: opts.warehouseId,
      sku_id: skuId,
      category,
      method: policyResolution.method,
      standard_cost_minor: standardCostRule
        ? Number(standardCostRule.standard_cost_minor)
        : null,
    });
    const activeLayers = (layersBySku.get(skuId) || []).map((layer) => ({
      ...layer,
      seq: Number(layer.seq || 1),
      unit_cost_minor: Number(layer.unit_cost_minor || 0),
      landed_addon_minor: Number(layer.landed_addon_minor || 0),
      original_qty: Number(layer.original_qty || 0),
      remaining_qty: Number(layer.remaining_qty || 0),
      remaining_value_minor: Number(layer.remaining_value_minor || 0),
    }));

    baseState.next_seq = Number(maxSeqBySku.get(skuId) || 0) + 1;
    if (activeLayers.length > 0) {
      baseState.layers = activeLayers.map((layer) => ({ ...layer }));
      baseState.qty_on_hand = activeLayers.reduce((sum, layer) => sum + Number(layer.remaining_qty || 0), 0);
      baseState.total_value_minor = activeLayers.reduce((sum, layer) => sum + Number(layer.remaining_value_minor || 0), 0);
      baseState.avg_unit_cost_minor =
        baseState.method === 'STANDARD_COST' && baseState.standard_cost_minor !== null
          ? baseState.standard_cost_minor
          : baseState.qty_on_hand > 0
            ? Math.round(baseState.total_value_minor / baseState.qty_on_hand)
            : 0;
    } else {
      const stockRow = stockBySku.get(skuId);
      if (stockRow && Number(stockRow.qty || 0) > 0) {
        const legacyQty = Number(stockRow.qty);
        const legacyUnitCost =
          baseState.method === 'STANDARD_COST' && baseState.standard_cost_minor !== null
            ? baseState.standard_cost_minor
            : Math.max(0, Number(skuRow.cost_price_minor || 0));
        baseState.qty_on_hand = legacyQty;
        baseState.avg_unit_cost_minor = legacyUnitCost;
        baseState.total_value_minor = Math.round(legacyQty * legacyUnitCost);
      }
    }

    loadedBySku.set(skuId, {
      state: baseState,
      prevLayers: activeLayers,
      policyResolution,
      standardCostRule,
    });
  }
  return loadedBySku;
}

function buildLayerSyncStatements(
  db: Env['DB'],
  prevLayers: readonly InventoryCostLayer[],
  nextState: SkuValuationState,
  nowIso: string
): D1Statement[] {
  const stmts: D1Statement[] = [];
  const prevMap = new Map(prevLayers.map((l) => [l.id, l]));
  const nextIds = new Set(nextState.layers.map((l) => l.id));

  for (const lyr of nextState.layers) {
    const prev = prevMap.get(lyr.id);
    if (!prev) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO inventory_cost_layers (
              id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
              lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
              seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
              remaining_value_minor, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              unit_cost_minor = excluded.unit_cost_minor,
              landed_addon_minor = excluded.landed_addon_minor,
              original_qty = excluded.original_qty,
              remaining_qty = excluded.remaining_qty,
              remaining_value_minor = excluded.remaining_value_minor,
              status = excluded.status,
              updated_at = excluded.updated_at
            WHERE inventory_cost_layers.business_id = excluded.business_id
              AND inventory_cost_layers.branch_id = excluded.branch_id
              AND inventory_cost_layers.warehouse_id = excluded.warehouse_id
              AND inventory_cost_layers.sku_id = excluded.sku_id`
          )
          .bind(
            lyr.id,
            nextState.business_id,
            nextState.branch_id,
            nextState.warehouse_id,
            nextState.sku_id,
            nextState.category,
            lyr.layer_type,
            lyr.lot_or_serial ?? null,
            lyr.batch_no ?? null,
            lyr.expiry_date ?? null,
            lyr.source_type,
            lyr.source_id,
            lyr.receipt_date,
            lyr.seq,
            lyr.unit_cost_minor,
            lyr.landed_addon_minor,
            lyr.original_qty,
            lyr.remaining_qty,
            lyr.remaining_value_minor,
            lyr.status,
            lyr.created_at || nowIso,
            lyr.updated_at || nowIso
          )
      );
    } else if (
      prev.remaining_qty !== lyr.remaining_qty ||
      prev.remaining_value_minor !== lyr.remaining_value_minor ||
      prev.unit_cost_minor !== lyr.unit_cost_minor ||
      prev.landed_addon_minor !== lyr.landed_addon_minor ||
      prev.status !== lyr.status
    ) {
      stmts.push(
        db
          .prepare(
            `UPDATE inventory_cost_layers
             SET unit_cost_minor = ?,
                 landed_addon_minor = ?,
                 original_qty = ?,
                 remaining_qty = ?,
                 remaining_value_minor = ?,
                 status = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ? AND warehouse_id = ? AND sku_id = ?`
          )
          .bind(
            lyr.unit_cost_minor,
            lyr.landed_addon_minor,
            lyr.original_qty,
            lyr.remaining_qty,
            lyr.remaining_value_minor,
            lyr.status,
            lyr.updated_at || nowIso,
            nextState.business_id,
            lyr.id,
            nextState.branch_id,
            nextState.warehouse_id,
            nextState.sku_id
          )
      );
    }
  }

  for (const prev of prevLayers) {
    if (!nextIds.has(prev.id)) {
      stmts.push(
        db
          .prepare(
            `UPDATE inventory_cost_layers
             SET remaining_qty = 0,
                 remaining_value_minor = 0,
                 status = 'EXHAUSTED',
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ? AND warehouse_id = ? AND sku_id = ?`
          )
          .bind(
            nowIso,
            nextState.business_id,
            prev.id,
            nextState.branch_id,
            nextState.warehouse_id,
            nextState.sku_id
          )
      );
    }
  }

  return stmts;
}

function buildStockLevelSyncStatements(
  db: Env['DB'],
  state: SkuValuationState,
  nowIso: string
): D1Statement[] {
  return [
    db
      .prepare(
        `INSERT INTO vendor_stock_levels (
          business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
          safety_buffer, reorder_level, rev, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?)
        ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
          qty = excluded.qty,
          rev = rev + 1,
          updated_at = excluded.updated_at`
      )
      .bind(
        state.business_id,
        state.sku_id,
        state.branch_id,
        state.warehouse_id,
        state.qty_on_hand,
        state.qty_on_hand,
        nowIso
      ),
    db
      .prepare(
        `UPDATE vendor_skus
         SET cost_price_minor = ?, updated_at = ?, rev = rev + 1
         WHERE business_id = ? AND id = ?`
      )
      .bind(
        state.avg_unit_cost_minor,
        nowIso,
        state.business_id,
        state.sku_id
      ),
  ];
}

function buildMovementInsertStatement(
  db: Env['DB'],
  opts: {
    id: string;
    businessId: string;
    branchId: string;
    warehouseId?: string;
    skuId: string;
    category: string;
    movementType:
      | 'RECEIPT'
      | 'ISSUE'
      | 'LANDED_COST'
      | 'PPV'
      | 'WRITE_DOWN_NRV'
      | 'IMPAIRMENT'
      | 'GIT_DISPATCH'
      | 'GIT_RECEIVE'
      | 'CONSIGNMENT_OUT_DISPATCH'
      | 'CONSIGNMENT_OUT_SALE'
      | 'CONSIGNMENT_OUT_RETURN'
      | 'CONSIGNMENT_IN_RECEIPT'
      | 'CONSIGNMENT_IN_SALE'
      | 'CONSIGNMENT_IN_RETURN'
      | 'ADJUSTMENT';
    movementDate: string;
    valuationMethod: InventoryValuationMethod;
    qtyDelta: number;
    unitCostMinor: number;
    totalCostMinor: number;
    landedCostMinor?: number;
    varianceMinor?: number;
    nrvWritedownMinor?: number;
    impairmentMinor?: number;
    lotOrSerial?: string | null;
    reasonCode?: string | null;
    reasonNote?: string | null;
    referenceId?: string | null;
    journalId?: string | null;
    idempotencyKey: string;
    createdBy: string;
    createdAt: string;
  }
): D1Statement {
  return db
    .prepare(
      `INSERT INTO inventory_movements (
        id, business_id, branch_id, warehouse_id, sku_id, category, movement_type,
        movement_date, valuation_method, qty_delta, unit_cost_minor, total_cost_minor,
        landed_cost_minor, variance_minor, nrv_writedown_minor, impairment_minor,
        lot_or_serial, reason_code, reason_note, reference_id, journal_id,
        idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      opts.id,
      opts.businessId,
      opts.branchId,
      opts.warehouseId || 'default',
      opts.skuId,
      opts.category,
      opts.movementType,
      opts.movementDate,
      opts.valuationMethod,
      opts.qtyDelta,
      opts.unitCostMinor,
      opts.totalCostMinor,
      opts.landedCostMinor ?? 0,
      opts.varianceMinor ?? 0,
      opts.nrvWritedownMinor ?? 0,
      opts.impairmentMinor ?? 0,
      opts.lotOrSerial ?? null,
      opts.reasonCode ?? null,
      opts.reasonNote ?? null,
      opts.referenceId ?? null,
      opts.journalId ?? null,
      opts.idempotencyKey,
      opts.createdBy,
      opts.createdAt
    );
}

export const inventoryValuationModule: WorkerModule = {
  name: 'inventory_valuation',
  register(router) {
    // 1. List valuation policies + policy change audit records + standard costs
    router.get('/api/v2/inventory/policies', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (scope !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Valuation policies are business-wide and require consolidated access.');
      }
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(
        ctx,
        url.searchParams.get('business_id')
      );
      const asOfDate =
        cleanText(url.searchParams.get('as_of_date'), 10) ||
        new Date().toISOString().slice(0, 10);
      const category = cleanText(url.searchParams.get('category'), 64);

      const [policiesRes, auditRes, stdRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, business_id, category, method, effective_from, effective_to,
                  verification_status, reason, created_by, created_at, updated_at
           FROM inventory_valuation_policies
           WHERE business_id = ?
           ORDER BY category ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<InventoryValuationPolicyRecord>(),
        env.DB.prepare(
          `SELECT id, business_id, policy_id, category, previous_method, new_method,
                  effective_from, effective_to, reason, changed_by, changed_at
           FROM inventory_valuation_policy_audit
           WHERE business_id = ?
           ORDER BY changed_at DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<InventoryPolicyAuditRecord>(),
        env.DB.prepare(
          `SELECT id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
                  verification_status, reason, created_by, created_at
           FROM inventory_standard_costs
           WHERE business_id = ?
           ORDER BY sku_id ASC, effective_from DESC
           LIMIT 200`
        )
          .bind(businessId)
          .all<StandardCostRuleRecord>(),
      ]);

      const policies = policiesRes.results || [];
      const effective = resolveEffectiveValuationPolicy(policies, {
        business_id: businessId,
        category,
        as_of_date: asOfDate,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        as_of_date: asOfDate,
        effective,
        policies,
        policy_audit: auditRes.results || [],
        standard_costs: stdRes.results || [],
      });
    });

    // 2. Create/update effective-dated valuation policy (per business '*' or per category) + audit record
    router.post('/api/v2/inventory/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const scope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      if (scope !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Valuation policies are business-wide and require consolidated access.');
      }
      requirePermission(ctx, 'inventory.adjust');
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const category = cleanText(body.category, 64) || '*';
      const newMethod = String(body.method || '').trim().toUpperCase();
      if (!isValidValuationMethod(newMethod)) {
        throw new GuardError(
          400,
          'INVALID_VALUATION_METHOD',
          `Unsupported method '${newMethod}'.`
        );
      }
      const effectiveFrom =
        cleanText(body.effective_from, 10) ||
        new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const reason = cleanText(body.reason, 240) || '';
      const verificationStatus =
        body.verification_status === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      const existingRes = await env.DB.prepare(
        `SELECT id, business_id, category, method, effective_from, effective_to,
                verification_status, reason, created_by, created_at, updated_at
         FROM inventory_valuation_policies
         WHERE business_id = ?
         ORDER BY effective_from DESC
         LIMIT 100`
      )
        .bind(businessId)
        .all<InventoryValuationPolicyRecord>();

      try {
        const { policy, audit } = buildValuationPolicyChange({
          business_id: businessId,
          category,
          new_method: newMethod,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          existing_policies: existingRes.results || [],
          reason,
          changed_by: actorUid,
          now_iso: nowIso,
        });

        const resultPayload = {
          ok: true,
          business_id: businessId,
          policy,
          audit,
        };

        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO inventory_valuation_policies (
              id, business_id, category, method, effective_from, effective_to,
              verification_status, reason, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, category, effective_from) DO UPDATE SET
              method = excluded.method,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              reason = excluded.reason,
              updated_at = excluded.updated_at`
          ).bind(
            policy.id,
            policy.business_id,
            policy.category,
            policy.method,
            policy.effective_from,
            policy.effective_to ?? null,
            policy.verification_status,
            policy.reason ?? null,
            policy.created_by ?? actorUid,
            policy.created_at,
            policy.updated_at
          ),
          env.DB.prepare(
            `INSERT INTO inventory_valuation_policy_audit (
              id, business_id, policy_id, category, previous_method, new_method,
              effective_from, effective_to, reason, changed_by, changed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            audit.id,
            audit.business_id,
            audit.policy_id,
            audit.category,
            audit.previous_method ?? null,
            audit.new_method,
            audit.effective_from,
            audit.effective_to ?? null,
            audit.reason,
            audit.changed_by,
            audit.changed_at
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'inventory_valuation_policies',
            policy.id,
            resultPayload,
            nowIso
          ),
        ];

        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          eventType: 'INVENTORY_VALUATION_POLICY_CHANGED',
          entityType: 'inventory_valuation_policy',
          entityId: policy.id,
          actorUid,
          actorRole: ctx.role,
          payload: audit,
          createdAt: nowIso,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 3. Set effective-dated Standard Cost for a SKU
    router.post('/api/v2/inventory/standard-costs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const scope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      if (scope !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Standard costs are business-wide and require consolidated access.');
      }
      requirePermission(ctx, 'inventory.adjust');
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const skuId = cleanText(body.sku_id, 64);
      const effectiveFrom =
        cleanText(body.effective_from, 10) ||
        new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const standardCostMinor = cleanIntMinor(body.standard_cost_minor);
      if (!skuId || standardCostMinor < 0) {
        throw new GuardError(
          400,
          'INVALID_STANDARD_COST',
          'sku_id and non-negative integer standard_cost_minor are required.'
        );
      }
      const sku = await env.DB.prepare(
        'SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1'
      )
        .bind(businessId, skuId)
        .first<{ id: string }>();
      if (!sku) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
      }

      const id = nextId('isc');
      const nowIso = new Date().toISOString();
      const verificationStatus =
        body.verification_status === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const reason = cleanText(body.reason, 200);
      const actorUid = ctx.staff_id || ctx.uid;

      const row: StandardCostRuleRecord = {
        id,
        business_id: businessId,
        sku_id: skuId,
        standard_cost_minor: standardCostMinor,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        reason,
        created_by: actorUid,
        created_at: nowIso,
      };
      const resultPayload = { ok: true, business_id: businessId, standard_cost: row };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO inventory_standard_costs (
            id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
            verification_status, reason, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, sku_id, effective_from) DO UPDATE SET
            standard_cost_minor = excluded.standard_cost_minor,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            reason = excluded.reason`
        ).bind(
          row.id,
          row.business_id,
          row.sku_id,
          row.standard_cost_minor,
          row.effective_from,
          row.effective_to ?? null,
          row.verification_status,
          row.reason ?? null,
          row.created_by,
          row.created_at
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'inventory_standard_costs',
          row.id,
          resultPayload,
          nowIso
        ),
      ]);

      return jsonResponse(resultPayload, 201);
    });

    // 4. Inspect SKU valuation state, active cost layers, and movements
    router.get('/api/v2/inventory/valuation', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const businessId = resolveBusinessId(
        ctx,
        url.searchParams.get('business_id')
      );
      const warehouseId =
        cleanText(url.searchParams.get('warehouse_id'), 48) || 'default';
      const skuId = cleanText(url.searchParams.get('sku_id'), 64);
      const asOfDate =
        cleanText(url.searchParams.get('as_of_date'), 10) ||
        new Date().toISOString().slice(0, 10);

      if (!skuId) {
        const [layersRes, movRes] = await Promise.all([
          env.DB.prepare(
            `SELECT sku_id, category,
                    COUNT(*) AS active_layers,
                    COALESCE(SUM(remaining_qty), 0) AS total_qty,
                    COALESCE(SUM(remaining_value_minor), 0) AS total_value_minor
             FROM inventory_cost_layers
             WHERE business_id = ? AND branch_id = ? AND warehouse_id = ? AND status != 'EXHAUSTED'
             GROUP BY sku_id, category
             ORDER BY sku_id ASC
             LIMIT 200`
          )
            .bind(businessId, branchId, warehouseId)
            .all<Record<string, unknown>>(),
          env.DB.prepare(
            `SELECT id, sku_id, movement_type, movement_date, valuation_method,
                    qty_delta, unit_cost_minor, total_cost_minor, landed_cost_minor,
                    variance_minor, nrv_writedown_minor, impairment_minor,
                    reason_code, reason_note, journal_id, created_at
             FROM inventory_movements
             WHERE business_id = ? AND branch_id = ?
             ORDER BY movement_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(businessId, branchId)
            .all<Record<string, unknown>>(),
        ]);
        return jsonResponse({
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          sku_summaries: layersRes.results || [],
          recent_movements: movRes.results || [],
        });
      }

      const [loaded, movRes] = await Promise.all([
        loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          asOfDate,
        }),
        env.DB.prepare(
          `SELECT id, movement_type, movement_date, valuation_method, qty_delta,
                  unit_cost_minor, total_cost_minor, landed_cost_minor, variance_minor,
                  nrv_writedown_minor, impairment_minor, lot_or_serial, reason_code,
                  reason_note, reference_id, journal_id, created_at
           FROM inventory_movements
           WHERE business_id = ? AND sku_id = ? AND branch_id = ?
           ORDER BY movement_date DESC, created_at DESC
           LIMIT 100`
        )
          .bind(businessId, skuId, branchId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        as_of_date: asOfDate,
        policy: loaded.policyResolution,
        standard_cost: loaded.standardCostRule,
        valuation: loaded.state,
        movements: movRes.results || [],
      });
    });

    // 5. Post inventory receipt (creates cost layer/pool, captures PPV if STANDARD_COST, posts via postJournal)
    router.post('/api/v2/inventory/receipts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }

      const receiptDate =
        cleanText(body.receipt_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const receiptId = cleanText(body.receipt_id, 64) || nextId('rcpt');
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          categoryOverride: cleanText(body.category, 64),
          asOfDate: receiptDate,
        });

        const res = applyReceiptToValuationState(
          loaded.state,
          {
            receipt_id: receiptId,
            receipt_date: receiptDate,
            qty: Number(body.qty),
            unit_cost_minor: cleanIntMinor(body.unit_cost_minor),
            landed_addon_minor: cleanIntMinor(body.landed_addon_minor ?? 0),
            total_actual_minor:
              body.total_actual_minor !== undefined
                ? cleanIntMinor(body.total_actual_minor)
                : undefined,
            lot_or_serial: cleanText(body.lot_or_serial, 80),
            batch_no: cleanText(body.batch_no, 80),
            expiry_date: cleanText(body.expiry_date, 10),
            credit_account_code: cleanText(body.credit_account_code, 16) || '2010',
            inventory_account_code:
              cleanText(body.inventory_account_code, 16) || '1300',
            ppv_account_code:
              cleanText(body.ppv_account_code, 16) || PURCHASE_PRICE_VARIANCE_CODE,
            input_vat_minor: cleanIntMinor(body.input_vat_minor ?? 0),
            input_vat_account_code:
              cleanText(body.input_vat_account_code, 16) || '1350',
            memo: cleanText(body.memo, 180) ?? undefined,
            created_by: actorUid,
          },
          {
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
            fx_rate: Number(body.fx_rate || 1),
            now_iso: nowIso,
          }
        );

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          movement_id: movId,
          journal_id: res.journal_input.id,
          method: res.next_state.method,
          received_qty: res.received_qty,
          actual_total_minor: res.actual_total_minor,
          inventory_posted_minor: res.inventory_posted_minor,
          ppv_minor: res.ppv_minor,
          unit_cost_after_minor: res.unit_cost_after_minor,
          qty_on_hand: res.next_state.qty_on_hand,
          total_value_minor: res.next_state.total_value_minor,
          created_layer: res.created_layer,
        };

        const extraStatements: D1Statement[] = [
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'RECEIPT',
            movementDate: receiptDate,
            valuationMethod: res.next_state.method,
            qtyDelta: res.received_qty,
            unitCostMinor: res.unit_cost_after_minor,
            totalCostMinor: res.inventory_posted_minor,
            landedCostMinor: cleanIntMinor(body.landed_addon_minor ?? 0),
            varianceMinor: res.ppv_minor,
            lotOrSerial: cleanText(body.lot_or_serial, 80),
            referenceId: receiptId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_movements',
            movId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        await enqueueAnalyticsAggregateJob(env.DB, {
          event_type: 'INVENTORY_MOVEMENT_POSTED',
          event_id: movId,
          business_id: businessId,
          branch_id: branchId,
          business_date: receiptDate,
          lines: [
            {
              sku_id: skuId,
              category: res.next_state.category,
              qty: 0,
              restocked_qty: res.received_qty,
            },
          ],
          tx_count_delta: 0,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 6. Post inventory issue / COGS recognition under active valuation method
    router.post('/api/v2/inventory/issues', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }

      const issueDate =
        cleanText(body.issue_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const issueId = cleanText(body.issue_id, 64) || nextId('iss');
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          categoryOverride: cleanText(body.category, 64),
          asOfDate: issueDate,
        });

        const res = applyIssueToValuationState(
          loaded.state,
          {
            issue_id: issueId,
            issue_date: issueDate,
            qty: Number(body.qty),
            lot_or_serial: cleanText(body.lot_or_serial, 80),
            layer_id: cleanText(body.layer_id, 64),
            cogs_account_code: cleanText(body.cogs_account_code, 16) || '5010',
            inventory_account_code:
              cleanText(body.inventory_account_code, 16) || '1300',
            memo: cleanText(body.memo, 180) ?? undefined,
            created_by: actorUid,
          },
          {
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
            fx_rate: Number(body.fx_rate || 1),
            now_iso: nowIso,
          }
        );

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          movement_id: movId,
          journal_id: res.journal_input.id,
          method: res.next_state.method,
          issued_qty: res.issued_qty,
          cogs_minor: res.cogs_minor,
          unit_cost_minor: res.unit_cost_minor,
          consumed_layers: res.consumed_layers,
          qty_on_hand: res.next_state.qty_on_hand,
          total_value_minor: res.next_state.total_value_minor,
        };

        const extraStatements: D1Statement[] = [
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'ISSUE',
            movementDate: issueDate,
            valuationMethod: res.next_state.method,
            qtyDelta: -res.issued_qty,
            unitCostMinor: res.unit_cost_minor,
            totalCostMinor: res.cogs_minor,
            lotOrSerial: cleanText(body.lot_or_serial, 80),
            referenceId: issueId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_movements',
            movId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        await enqueueAnalyticsAggregateJob(env.DB, {
          event_type: 'INVENTORY_MOVEMENT_POSTED',
          event_id: movId,
          business_id: businessId,
          branch_id: branchId,
          business_date: issueDate,
          lines: [
            {
              sku_id: skuId,
              category: res.next_state.category,
              qty: 0,
              adjusted_qty: -res.issued_qty,
            },
          ],
          tx_count_delta: 0,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 7. Allocate Landed Costs (freight, customs, handling) across receipt lines & update carrying layers
    router.post('/api/v2/inventory/landed-costs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const allocationDate =
        cleanText(body.allocation_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const basisRaw = String(body.basis || 'VALUE').trim().toUpperCase();
      if (!['VALUE', 'QTY', 'WEIGHT', 'EQUAL'].includes(basisRaw)) {
        throw new GuardError(
          400,
          'INVALID_ALLOCATION_BASIS',
          'basis must be VALUE, QTY, WEIGHT, or EQUAL.'
        );
      }
      const basis = basisRaw as LandedCostBasis;
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0 || rawLines.length > 50) {
        throw new GuardError(
          400,
          'INVALID_ALLOCATION',
          'lines must contain between 1 and 50 items.'
        );
      }

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const allocId = cleanText(body.allocation_id, 64) || nextId('lnd');

      try {
        const uniqueSkuIds = Array.from(
          new Set(
            rawLines.map((l) => String((l as Record<string, unknown>).sku_id || '').trim()).filter(Boolean)
          )
        );
        const loadedMap = new Map<string, LoadedSkuValuationContext>();
        for (const skuId of uniqueSkuIds) {
          const loaded = await loadSkuValuationState(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId,
            asOfDate: allocationDate,
          });
          loadedMap.set(skuId, loaded);
        }

        const linesInput: LandedCostLineInput[] = rawLines.map((raw, idx) => {
          const r = raw as Record<string, unknown>;
          const skuId = cleanText(r.sku_id, 64) || '';
          const loaded = loadedMap.get(skuId);
          return {
            line_id: cleanText(r.line_id, 64) || `ln_${idx + 1}`,
            sku_id: skuId,
            layer_id: cleanText(r.layer_id, 64) ?? undefined,
            qty: Number(r.qty),
            base_value_minor: cleanIntMinor(r.base_value_minor),
            weight_kg: r.weight_kg !== undefined ? Number(r.weight_kg) : undefined,
            is_standard_cost:
              r.is_standard_cost !== undefined
                ? Boolean(r.is_standard_cost)
                : loaded?.state.method === 'STANDARD_COST',
            standard_cost_minor:
              loaded?.state.standard_cost_minor ?? undefined,
          };
        });

        const allocRes = allocateLandedCosts({
          allocation_id: allocId,
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          allocation_date: allocationDate,
          basis,
          freight_minor: cleanIntMinor(body.freight_minor ?? 0),
          customs_minor: cleanIntMinor(body.customs_minor ?? 0),
          handling_minor: cleanIntMinor(body.handling_minor ?? 0),
          lines: linesInput,
          inventory_account_code:
            cleanText(body.inventory_account_code, 16) || '1300',
          credit_account_code:
            cleanText(body.credit_account_code, 16) || LANDED_COST_CLEARING_CODE,
          ppv_account_code:
            cleanText(body.ppv_account_code, 16) || PURCHASE_PRICE_VARIANCE_CODE,
          memo: cleanText(body.memo, 180) ?? undefined,
          created_by: actorUid,
          now_iso: nowIso,
        });

        const extraStatements: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO inventory_landed_costs (
              id, business_id, branch_id, allocation_date, allocation_basis,
              freight_minor, customs_minor, handling_minor, total_landed_minor,
              credit_account_code, allocations_json, journal_id, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            allocId,
            businessId,
            branchId,
            allocationDate,
            basis,
            allocRes.freight_minor,
            allocRes.customs_minor,
            allocRes.handling_minor,
            allocRes.total_landed_minor,
            cleanText(body.credit_account_code, 16) || LANDED_COST_CLEARING_CODE,
            JSON.stringify(allocRes.lines),
            allocRes.journal_input.id,
            scopedIdempotencyKey,
            actorUid,
            nowIso
          ),
        ];

        // Update each affected SKU state & subledger movement
        for (const aln of allocRes.lines) {
          const loaded = loadedMap.get(aln.sku_id);
          if (!loaded) continue;
          const updatedState = applyLandedAddonToValuationState(loaded.state, {
            addon_minor: aln.allocated_total_minor,
            layer_id: aln.layer_id,
            now_iso: nowIso,
          });
          extraStatements.push(
            ...buildLayerSyncStatements(
              env.DB,
              loaded.prevLayers,
              updatedState,
              nowIso
            ),
            ...buildStockLevelSyncStatements(env.DB, updatedState, nowIso),
            buildMovementInsertStatement(env.DB, {
              id: nextId('imov'),
              businessId,
              branchId,
              warehouseId,
              skuId: aln.sku_id,
              category: updatedState.category,
              movementType: 'LANDED_COST',
              movementDate: allocationDate,
              valuationMethod: updatedState.method,
              qtyDelta: 0,
              unitCostMinor: updatedState.avg_unit_cost_minor,
              totalCostMinor: aln.allocated_total_minor,
              landedCostMinor: aln.allocated_total_minor,
              varianceMinor: aln.ppv_minor,
              referenceId: allocId,
              journalId: allocRes.journal_input.id,
              idempotencyKey: `${scopedIdempotencyKey}:${aln.line_id}`,
              createdBy: actorUid,
              createdAt: nowIso,
            })
          );
          loaded.state = updatedState;
          loaded.prevLayers = updatedState.layers.map((l) => ({ ...l }));
        }

        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          allocation_id: allocId,
          journal_id: allocRes.journal_input.id,
          allocation: allocRes,
        };

        extraStatements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_landed_costs',
            allocId,
            resultPayload,
            nowIso
          )
        );

        await postJournal(env.DB, allocRes.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 8. Post Write-Down to Net Realisable Value (NRV)
    router.post('/api/v2/inventory/writedowns', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }

      const entryDate =
        cleanText(body.entry_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const writedownId = cleanText(body.writedown_id, 64) || nextId('nrv');
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          asOfDate: entryDate,
        });

        const res = applyNrvWriteDownToState(loaded.state, {
          writedown_id: writedownId,
          entry_date: entryDate,
          estimated_selling_price_per_unit_minor: cleanIntMinor(
            body.estimated_selling_price_per_unit_minor
          ),
          estimated_costs_to_sell_per_unit_minor: cleanIntMinor(
            body.estimated_costs_to_sell_per_unit_minor ?? 0
          ),
          reason_note: cleanText(body.reason_note, 180) ?? undefined,
          expense_account_code:
            cleanText(body.expense_account_code, 16) ||
            INVENTORY_WRITEDOWN_EXPENSE_CODE,
          inventory_account_code:
            cleanText(body.inventory_account_code, 16) || '1300',
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          created_by: actorUid,
          now_iso: nowIso,
        });

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          movement_id: res.write_down_minor > 0 ? movId : null,
          journal_id: res.journal_input?.id ?? null,
          carrying_before_minor: res.carrying_before_minor,
          nrv_total_minor: res.nrv_total_minor,
          write_down_minor: res.write_down_minor,
          carrying_after_minor: res.carrying_after_minor,
          valuation: res.next_state,
        };

        if (res.write_down_minor === 0 || !res.journal_input) {
          await runBatches(env.DB, [
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'inventory_movements',
              writedownId,
              resultPayload,
              nowIso
            ),
          ]);
          return jsonResponse(resultPayload, 200);
        }

        const extraStatements: D1Statement[] = [
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'WRITE_DOWN_NRV',
            movementDate: entryDate,
            valuationMethod: res.next_state.method,
            qtyDelta: 0,
            unitCostMinor: res.next_state.avg_unit_cost_minor,
            totalCostMinor: res.write_down_minor,
            nrvWritedownMinor: res.write_down_minor,
            reasonCode: 'REVALUATION',
            reasonNote: cleanText(body.reason_note, 180) || 'NRV lower of cost and NRV',
            referenceId: writedownId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_movements',
            movId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 9. Post Inventory Impairment (targeted layer or pool)
    router.post('/api/v2/inventory/impairments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }

      const entryDate =
        cleanText(body.entry_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const impairmentId = cleanText(body.impairment_id, 64) || nextId('imp');
      const reason = cleanText(body.reason, 200) || '';
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          asOfDate: entryDate,
        });

        const res = applyImpairmentToState(loaded.state, {
          impairment_id: impairmentId,
          entry_date: entryDate,
          recoverable_amount_minor: cleanIntMinor(
            body.recoverable_amount_minor ?? 0
          ),
          lot_or_serial: cleanText(body.lot_or_serial, 80),
          layer_id: cleanText(body.layer_id, 64),
          reason,
          expense_account_code:
            cleanText(body.expense_account_code, 16) ||
            INVENTORY_IMPAIRMENT_EXPENSE_CODE,
          inventory_account_code:
            cleanText(body.inventory_account_code, 16) || '1300',
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          created_by: actorUid,
          now_iso: nowIso,
        });

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          movement_id: res.impairment_minor > 0 ? movId : null,
          journal_id: res.journal_input?.id ?? null,
          carrying_before_minor: res.carrying_before_minor,
          recoverable_amount_minor: res.recoverable_amount_minor,
          impairment_minor: res.impairment_minor,
          carrying_after_minor: res.carrying_after_minor,
          valuation: res.next_state,
        };

        if (res.impairment_minor === 0 || !res.journal_input) {
          await runBatches(env.DB, [
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'inventory_movements',
              impairmentId,
              resultPayload,
              nowIso
            ),
          ]);
          return jsonResponse(resultPayload, 200);
        }

        const extraStatements: D1Statement[] = [
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'IMPAIRMENT',
            movementDate: entryDate,
            valuationMethod: res.next_state.method,
            qtyDelta: 0,
            unitCostMinor: res.next_state.avg_unit_cost_minor,
            totalCostMinor: res.impairment_minor,
            impairmentMinor: res.impairment_minor,
            lotOrSerial: cleanText(body.lot_or_serial, 80),
            reasonCode: 'DAMAGE',
            reasonNote: reason,
            referenceId: impairmentId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_movements',
            movId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 10. Goods in Transit: Dispatch
    router.post('/api/v2/inventory/git/dispatch', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      const supplierName = cleanText(body.supplier_name, 120);
      const shipmentRef = cleanText(body.shipment_ref, 64) || nextId('SHP');
      if (!skuId || !supplierName) {
        throw new GuardError(
          400,
          'INVALID_GIT',
          'sku_id and supplier_name are required for GIT dispatch.'
        );
      }

      const dispatchDate =
        cleanText(body.dispatch_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const gitId = cleanText(body.git_id, 64) || nextId('git');
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          categoryOverride: cleanText(body.category, 64),
          asOfDate: dispatchDate,
        });

        const res = buildGoodsInTransitDispatchJournalInput({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          git_id: gitId,
          shipment_ref: shipmentRef,
          sku_id: skuId,
          dispatch_date: dispatchDate,
          qty: Number(body.qty),
          unit_cost_minor: cleanIntMinor(body.unit_cost_minor),
          freight_minor: cleanIntMinor(body.freight_minor ?? 0),
          customs_minor: cleanIntMinor(body.customs_minor ?? 0),
          handling_minor: cleanIntMinor(body.handling_minor ?? 0),
          git_account_code:
            cleanText(body.git_account_code, 16) || GOODS_IN_TRANSIT_CODE,
          credit_account_code:
            cleanText(body.credit_account_code, 16) || '2010',
          created_by: actorUid,
          created_at: nowIso,
        });

        const qtyShipped = Number(body.qty);
        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          git_id: gitId,
          shipment_ref: shipmentRef,
          journal_id: res.journal_input.id,
          total_transit_minor: res.total_transit_minor,
          status: 'IN_TRANSIT',
        };

        const extraStatements: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO inventory_goods_in_transit (
              id, business_id, branch_id, warehouse_id, sku_id, category, shipment_ref,
              supplier_id, supplier_name, dispatch_date, expected_arrival_date,
              qty_shipped, qty_received, qty_short, unit_cost_minor, freight_minor,
              customs_minor, handling_minor, total_transit_minor, status,
              dispatch_journal_id, receive_journal_id, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, 'IN_TRANSIT', ?, NULL, ?, ?, ?, ?)`
          ).bind(
            gitId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            loaded.state.category,
            shipmentRef,
            cleanText(body.supplier_id, 64),
            supplierName,
            dispatchDate,
            cleanText(body.expected_arrival_date, 10),
            qtyShipped,
            cleanIntMinor(body.unit_cost_minor),
            cleanIntMinor(body.freight_minor ?? 0),
            cleanIntMinor(body.customs_minor ?? 0),
            cleanIntMinor(body.handling_minor ?? 0),
            res.total_transit_minor,
            res.journal_input.id,
            scopedIdempotencyKey,
            actorUid,
            nowIso,
            nowIso
          ),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: loaded.state.category,
            movementType: 'GIT_DISPATCH',
            movementDate: dispatchDate,
            valuationMethod: loaded.state.method,
            qtyDelta: 0,
            unitCostMinor: Math.round(res.total_transit_minor / qtyShipped),
            totalCostMinor: res.total_transit_minor,
            landedCostMinor:
              cleanIntMinor(body.freight_minor ?? 0) +
              cleanIntMinor(body.customs_minor ?? 0) +
              cleanIntMinor(body.handling_minor ?? 0),
            referenceId: gitId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_goods_in_transit',
            gitId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 11. Goods in Transit: Receive into warehouse valuation
    router.post('/api/v2/inventory/git/receive', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const gitId = cleanText(body.git_id, 64);
      if (!gitId) {
        throw new GuardError(400, 'MISSING_GIT_ID', 'git_id is required.');
      }

      const gitRow = await env.DB.prepare(
        `SELECT * FROM inventory_goods_in_transit WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, gitId)
        .first<Record<string, unknown>>();
      if (!gitRow) {
        throw new GuardError(404, 'GIT_NOT_FOUND', `GIT shipment ${gitId} not found.`);
      }

      const branchId = resolveTenantBranchId(ctx, gitRow.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);
      if (gitRow.status === 'RECEIVED') {
        throw new GuardError(409, 'ALREADY_RECEIVED', `GIT shipment ${gitId} is already received.`);
      }

      const warehouseId = String(gitRow.warehouse_id || 'default');
      const skuId = String(gitRow.sku_id);
      const receiveDate =
        cleanText(body.receive_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const qtyReceived = Number(body.qty_received);
      const qtyShort = Math.max(0, Number(body.qty_short ?? 0));
      const qtyAlreadyCleared =
        Number(gitRow.qty_received || 0) + Number(gitRow.qty_short || 0);
      const qtyShipped = Number(gitRow.qty_shipped || 0);
      if (qtyAlreadyCleared + qtyReceived + qtyShort - 1e-6 > qtyShipped) {
        throw new GuardError(
          400,
          'INVALID_QUANTITY',
          `Received + short exceeds shipped quantity (${qtyShipped}).`
        );
      }

      const transitUnitCostMinor =
        body.transit_unit_cost_minor !== undefined
          ? cleanIntMinor(body.transit_unit_cost_minor)
          : Math.round(Number(gitRow.total_transit_minor || 0) / qtyShipped);
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          categoryOverride: String(gitRow.category || 'General'),
          asOfDate: receiveDate,
        });

        const res = buildGoodsInTransitReceiveJournalInput({
          state: loaded.state,
          git_id: gitId,
          shipment_ref: String(gitRow.shipment_ref),
          receive_date: receiveDate,
          qty_received: qtyReceived,
          qty_short: qtyShort,
          transit_unit_cost_minor: transitUnitCostMinor,
          lot_or_serial: cleanText(body.lot_or_serial, 80),
          batch_no: cleanText(body.batch_no, 80),
          expiry_date: cleanText(body.expiry_date, 10),
          git_account_code:
            cleanText(body.git_account_code, 16) || GOODS_IN_TRANSIT_CODE,
          inventory_account_code:
            cleanText(body.inventory_account_code, 16) || '1300',
          shortage_account_code:
            cleanText(body.shortage_account_code, 16) || '5105',
          ppv_account_code:
            cleanText(body.ppv_account_code, 16) || PURCHASE_PRICE_VARIANCE_CODE,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          created_by: actorUid,
          now_iso: nowIso,
        });

        const nextQtyRec = Number(gitRow.qty_received || 0) + qtyReceived;
        const nextQtyShort = Number(gitRow.qty_short || 0) + qtyShort;
        const nextStatus =
          nextQtyRec + nextQtyShort + 1e-6 >= qtyShipped
            ? 'RECEIVED'
            : 'PARTIAL';

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          git_id: gitId,
          status: nextStatus,
          journal_id: res.journal_input.id,
          received_value_minor: res.received_value_minor,
          shortage_loss_minor: res.shortage_loss_minor,
          ppv_minor: res.ppv_minor,
          qty_on_hand: res.next_state.qty_on_hand,
          total_value_minor: res.next_state.total_value_minor,
        };

        const extraStatements: D1Statement[] = [
          env.DB.prepare(
            `UPDATE inventory_goods_in_transit
             SET qty_received = ?, qty_short = ?, status = ?,
                 receive_journal_id = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            nextQtyRec,
            nextQtyShort,
            nextStatus,
            res.journal_input.id,
            nowIso,
            businessId,
            gitId,
            branchId
          ),
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'GIT_RECEIVE',
            movementDate: receiveDate,
            valuationMethod: res.next_state.method,
            qtyDelta: qtyReceived,
            unitCostMinor: res.next_state.avg_unit_cost_minor,
            totalCostMinor: res.received_value_minor,
            varianceMinor: res.ppv_minor,
            lotOrSerial: cleanText(body.lot_or_serial, 80),
            referenceId: gitId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_goods_in_transit',
            gitId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 12. Consignment Stock Operations (OUT_DISPATCH, OUT_SALE, OUT_RETURN, IN_RECEIPT, IN_SALE, IN_RETURN)
    router.post('/api/v2/inventory/consignment', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);

      const action = String(body.action || '').trim().toUpperCase();
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const entryDate =
        cleanText(body.entry_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        if (action === 'OUT_DISPATCH') {
          const skuId = cleanText(body.sku_id, 64);
          const counterpartyName = cleanText(body.counterparty_name, 120);
          if (!skuId || !counterpartyName) {
            throw new GuardError(
              400,
              'INVALID_CONSIGNMENT',
              'sku_id and counterparty_name are required for OUT_DISPATCH.'
            );
          }
          const consId = cleanText(body.consignment_id, 64) || nextId('cns');
          const lotRef = cleanText(body.lot_ref, 64) || consId;
          const qty = Number(body.qty);

          const loaded = await loadSkuValuationState(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId,
            categoryOverride: cleanText(body.category, 64),
            asOfDate: entryDate,
          });

          const res = buildConsignmentOutDispatchJournalInput({
            state: loaded.state,
            consignment_id: consId,
            lot_ref: lotRef,
            dispatch_date: entryDate,
            qty,
            lot_or_serial: cleanText(body.lot_or_serial, 80),
            inventory_account_code:
              cleanText(body.inventory_account_code, 16) || '1300',
            consignment_asset_code:
              cleanText(body.consignment_asset_code, 16) ||
              CONSIGNMENT_OUT_ASSET_CODE,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            created_by: actorUid,
            now_iso: nowIso,
          });

          const unitCost = Math.round(res.transferred_value_minor / qty);
          const movId = nextId('imov');
          const resultPayload = {
            ok: true,
            business_id: businessId,
            consignment_id: consId,
            action,
            journal_id: res.journal_input.id,
            transferred_value_minor: res.transferred_value_minor,
            qty_on_hand: res.next_state.qty_on_hand,
          };

          const extraStatements: D1Statement[] = [
            env.DB.prepare(
              `INSERT INTO inventory_consignment_lots (
                id, business_id, branch_id, direction, counterparty_id, counterparty_name,
                sku_id, category, lot_ref, qty_initial, qty_remaining, unit_cost_minor,
                agreed_remit_minor, status, journal_id, idempotency_key, created_by,
                created_at, updated_at
              ) VALUES (?, ?, ?, 'CONSIGNMENT_OUT', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', ?, ?, ?, ?, ?)`
            ).bind(
              consId,
              businessId,
              branchId,
              cleanText(body.counterparty_id, 64),
              counterpartyName,
              skuId,
              loaded.state.category,
              lotRef,
              qty,
              qty,
              unitCost,
              res.journal_input.id,
              scopedIdempotencyKey,
              actorUid,
              nowIso,
              nowIso
            ),
            ...buildLayerSyncStatements(
              env.DB,
              loaded.prevLayers,
              res.next_state,
              nowIso
            ),
            ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
            buildMovementInsertStatement(env.DB, {
              id: movId,
              businessId,
              branchId,
              warehouseId,
              skuId,
              category: loaded.state.category,
              movementType: 'CONSIGNMENT_OUT_DISPATCH',
              movementDate: entryDate,
              valuationMethod: loaded.state.method,
              qtyDelta: -qty,
              unitCostMinor: unitCost,
              totalCostMinor: res.transferred_value_minor,
              lotOrSerial: cleanText(body.lot_or_serial, 80),
              referenceId: consId,
              journalId: res.journal_input.id,
              idempotencyKey: scopedIdempotencyKey,
              createdBy: actorUid,
              createdAt: nowIso,
            }),
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'inventory_consignment_lots',
              consId,
              resultPayload,
              nowIso
            ),
          ];

          await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
            extraStatements,
          });
          return jsonResponse(resultPayload, 201);
        }

        if (action === 'OUT_SALE' || action === 'OUT_RETURN') {
          const consId = cleanText(body.consignment_id, 64);
          if (!consId) {
            throw new GuardError(400, 'MISSING_CONSIGNMENT_ID', 'consignment_id is required.');
          }
          const lot = await env.DB.prepare(
            `SELECT * FROM inventory_consignment_lots
             WHERE business_id = ? AND id = ? AND branch_id = ? AND direction = 'CONSIGNMENT_OUT'
             LIMIT 1`
          )
            .bind(businessId, consId, branchId)
            .first<Record<string, unknown>>();
          if (!lot) {
            throw new GuardError(404, 'CONSIGNMENT_NOT_FOUND', `Consignment-out lot ${consId} not found.`);
          }
          const qty = Number(body.qty);
          const rem = Number(lot.qty_remaining || 0);
          if (qty <= 0 || qty - 1e-9 > rem) {
            throw new GuardError(400, 'INVALID_QUANTITY', `Quantity ${qty} exceeds remaining consignment qty ${rem}.`);
          }
          const skuId = String(lot.sku_id);
          const lotRef = String(lot.lot_ref);
          const unitCostMinor = Number(lot.unit_cost_minor || 0);
          const nextRem = Math.max(0, rem - qty);
          const nextStatus =
            nextRem <= 1e-9
              ? action === 'OUT_RETURN'
                ? 'RETURNED'
                : 'DEPLETED'
              : 'OPEN';

          if (action === 'OUT_SALE') {
            const loaded = await loadSkuValuationState(env.DB, {
              businessId,
              branchId,
              warehouseId,
              skuId,
              asOfDate: entryDate,
            });
            const res = buildConsignmentOutSaleJournalInput({
              business_id: businessId,
              legal_entity_id: resolveLegalEntityId(ctx, branchId),
              branch_id: branchId,
              consignment_id: consId,
              lot_ref: lotRef,
              sale_date: entryDate,
              sku_id: skuId,
              qty,
              unit_cost_minor: unitCostMinor,
              cogs_account_code: cleanText(body.cogs_account_code, 16) || '5010',
              consignment_asset_code:
                cleanText(body.consignment_asset_code, 16) ||
                CONSIGNMENT_OUT_ASSET_CODE,
              created_by: actorUid,
              created_at: nowIso,
            });
            const movId = nextId('imov');
            const resultPayload = {
              ok: true,
              business_id: businessId,
              consignment_id: consId,
              action,
              journal_id: res.journal_input.id,
              cogs_minor: res.cogs_minor,
              qty_remaining: nextRem,
              status: nextStatus,
            };
            await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
              extraStatements: [
                env.DB.prepare(
                  `UPDATE inventory_consignment_lots
                   SET qty_remaining = ?, status = ?, updated_at = ?
                   WHERE business_id = ? AND id = ? AND branch_id = ?`
                ).bind(nextRem, nextStatus, nowIso, businessId, consId, branchId),
                buildMovementInsertStatement(env.DB, {
                  id: movId,
                  businessId,
                  branchId,
                  warehouseId,
                  skuId,
                  category: String(lot.category || 'General'),
                  movementType: 'CONSIGNMENT_OUT_SALE',
                  movementDate: entryDate,
                  valuationMethod: loaded.state.method,
                  qtyDelta: 0,
                  unitCostMinor,
                  totalCostMinor: res.cogs_minor,
                  referenceId: consId,
                  journalId: res.journal_input.id,
                  idempotencyKey: scopedIdempotencyKey,
                  createdBy: actorUid,
                  createdAt: nowIso,
                }),
                buildIdempotencyStatement(
                  env.DB,
                  businessId,
                  scopedIdempotencyKey,
                  'inventory_consignment_lots',
                  consId,
                  resultPayload,
                  nowIso
                ),
              ],
            });
            return jsonResponse(resultPayload, 201);
          } else {
            const loaded = await loadSkuValuationState(env.DB, {
              businessId,
              branchId,
              warehouseId,
              skuId,
              categoryOverride: String(lot.category || 'General'),
              asOfDate: entryDate,
            });
            const res = buildConsignmentOutReturnJournalInput({
              state: loaded.state,
              consignment_id: consId,
              lot_ref: lotRef,
              return_date: entryDate,
              qty,
              unit_cost_minor: unitCostMinor,
              lot_or_serial: cleanText(body.lot_or_serial, 80) || lotRef,
              inventory_account_code:
                cleanText(body.inventory_account_code, 16) || '1300',
              consignment_asset_code:
                cleanText(body.consignment_asset_code, 16) ||
                CONSIGNMENT_OUT_ASSET_CODE,
              legal_entity_id: resolveLegalEntityId(ctx, branchId),
              created_by: actorUid,
              now_iso: nowIso,
            });
            const movId = nextId('imov');
            const resultPayload = {
              ok: true,
              business_id: businessId,
              consignment_id: consId,
              action,
              journal_id: res.journal_input.id,
              returned_value_minor: res.returned_value_minor,
              qty_remaining: nextRem,
              status: nextStatus,
              qty_on_hand: res.next_state.qty_on_hand,
            };
            await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
              extraStatements: [
                env.DB.prepare(
                  `UPDATE inventory_consignment_lots
                   SET qty_remaining = ?, status = ?, updated_at = ?
                   WHERE business_id = ? AND id = ? AND branch_id = ?`
                ).bind(nextRem, nextStatus, nowIso, businessId, consId, branchId),
                ...buildLayerSyncStatements(
                  env.DB,
                  loaded.prevLayers,
                  res.next_state,
                  nowIso
                ),
                ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
                buildMovementInsertStatement(env.DB, {
                  id: movId,
                  businessId,
                  branchId,
                  warehouseId,
                  skuId,
                  category: res.next_state.category,
                  movementType: 'CONSIGNMENT_OUT_RETURN',
                  movementDate: entryDate,
                  valuationMethod: res.next_state.method,
                  qtyDelta: qty,
                  unitCostMinor,
                  totalCostMinor: res.returned_value_minor,
                  referenceId: consId,
                  journalId: res.journal_input.id,
                  idempotencyKey: scopedIdempotencyKey,
                  createdBy: actorUid,
                  createdAt: nowIso,
                }),
                buildIdempotencyStatement(
                  env.DB,
                  businessId,
                  scopedIdempotencyKey,
                  'inventory_consignment_lots',
                  consId,
                  resultPayload,
                  nowIso
                ),
              ],
            });
            return jsonResponse(resultPayload, 201);
          }
        }

        if (action === 'IN_RECEIPT') {
          // IAS 2: Consignment-in stock belongs to consignor; record memorandum lot without debiting Inventory Asset (1300).
          const skuId = cleanText(body.sku_id, 64);
          const counterpartyName = cleanText(body.counterparty_name, 120);
          const agreedRemitMinor = cleanIntMinor(body.agreed_remit_minor);
          const qty = Number(body.qty);
          if (!skuId || !counterpartyName || qty <= 0 || agreedRemitMinor <= 0) {
            throw new GuardError(
              400,
              'INVALID_CONSIGNMENT',
              'sku_id, counterparty_name, qty > 0, and agreed_remit_minor > 0 are required.'
            );
          }
          const consId = cleanText(body.consignment_id, 64) || nextId('cns');
          const lotRef = cleanText(body.lot_ref, 64) || consId;
          const loaded = await loadSkuValuationState(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId,
            categoryOverride: cleanText(body.category, 64),
            asOfDate: entryDate,
          });
          const movId = nextId('imov');
          const resultPayload = {
            ok: true,
            business_id: businessId,
            consignment_id: consId,
            action,
            journal_id: null,
            note: 'Consignment-in receipt recorded in memo subledger; liability/COGS recognized upon sale (IAS 2).',
            qty_remaining: qty,
            agreed_remit_minor: agreedRemitMinor,
          };

          await runBatches(env.DB, [
            env.DB.prepare(
              `INSERT INTO inventory_consignment_lots (
                id, business_id, branch_id, direction, counterparty_id, counterparty_name,
                sku_id, category, lot_ref, qty_initial, qty_remaining, unit_cost_minor,
                agreed_remit_minor, status, journal_id, idempotency_key, created_by,
                created_at, updated_at
              ) VALUES (?, ?, ?, 'CONSIGNMENT_IN', ?, ?, ?, ?, ?, ?, ?, 0, ?, 'OPEN', NULL, ?, ?, ?, ?)`
            ).bind(
              consId,
              businessId,
              branchId,
              cleanText(body.counterparty_id, 64),
              counterpartyName,
              skuId,
              loaded.state.category,
              lotRef,
              qty,
              qty,
              agreedRemitMinor,
              scopedIdempotencyKey,
              actorUid,
              nowIso,
              nowIso
            ),
            buildMovementInsertStatement(env.DB, {
              id: movId,
              businessId,
              branchId,
              warehouseId,
              skuId,
              category: loaded.state.category,
              movementType: 'CONSIGNMENT_IN_RECEIPT',
              movementDate: entryDate,
              valuationMethod: loaded.state.method,
              qtyDelta: 0,
              unitCostMinor: agreedRemitMinor,
              totalCostMinor: 0,
              referenceId: consId,
              journalId: null,
              idempotencyKey: scopedIdempotencyKey,
              createdBy: actorUid,
              createdAt: nowIso,
            }),
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'inventory_consignment_lots',
              consId,
              resultPayload,
              nowIso
            ),
          ]);
          return jsonResponse(resultPayload, 201);
        }

        if (action === 'IN_SALE' || action === 'IN_RETURN') {
          const consId = cleanText(body.consignment_id, 64);
          if (!consId) {
            throw new GuardError(400, 'MISSING_CONSIGNMENT_ID', 'consignment_id is required.');
          }
          const lot = await env.DB.prepare(
            `SELECT * FROM inventory_consignment_lots
             WHERE business_id = ? AND id = ? AND branch_id = ? AND direction = 'CONSIGNMENT_IN'
             LIMIT 1`
          )
            .bind(businessId, consId, branchId)
            .first<Record<string, unknown>>();
          if (!lot) {
            throw new GuardError(404, 'CONSIGNMENT_NOT_FOUND', `Consignment-in lot ${consId} not found.`);
          }
          const qty = Number(body.qty);
          const rem = Number(lot.qty_remaining || 0);
          if (qty <= 0 || qty - 1e-9 > rem) {
            throw new GuardError(400, 'INVALID_QUANTITY', `Quantity ${qty} exceeds remaining consignment qty ${rem}.`);
          }
          const skuId = String(lot.sku_id);
          const lotRef = String(lot.lot_ref);
          const agreedRemit = Number(lot.agreed_remit_minor || 0);
          const nextRem = Math.max(0, rem - qty);
          const nextStatus =
            nextRem <= 1e-9
              ? action === 'IN_RETURN'
                ? 'RETURNED'
                : 'DEPLETED'
              : 'OPEN';

          const loaded = await loadSkuValuationState(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId,
            asOfDate: entryDate,
          });
          const movId = nextId('imov');

          if (action === 'IN_RETURN') {
            const resultPayload = {
              ok: true,
              business_id: businessId,
              consignment_id: consId,
              action,
              journal_id: null,
              qty_remaining: nextRem,
              status: nextStatus,
            };
            await runBatches(env.DB, [
              env.DB.prepare(
                `UPDATE inventory_consignment_lots
                 SET qty_remaining = ?, status = ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND branch_id = ?`
              ).bind(nextRem, nextStatus, nowIso, businessId, consId, branchId),
              buildMovementInsertStatement(env.DB, {
                id: movId,
                businessId,
                branchId,
                warehouseId,
                skuId,
                category: String(lot.category || 'General'),
                movementType: 'CONSIGNMENT_IN_RETURN',
                movementDate: entryDate,
                valuationMethod: loaded.state.method,
                qtyDelta: 0,
                unitCostMinor: agreedRemit,
                totalCostMinor: 0,
                referenceId: consId,
                journalId: null,
                idempotencyKey: scopedIdempotencyKey,
                createdBy: actorUid,
                createdAt: nowIso,
              }),
              buildIdempotencyStatement(
                env.DB,
                businessId,
                scopedIdempotencyKey,
                'inventory_consignment_lots',
                consId,
                resultPayload,
                nowIso
              ),
            ]);
            return jsonResponse(resultPayload, 200);
          }

          const res = buildConsignmentInSaleJournalInput({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            consignment_id: consId,
            lot_ref: lotRef,
            sale_date: entryDate,
            sku_id: skuId,
            qty,
            agreed_remit_unit_minor: agreedRemit,
            cogs_account_code: cleanText(body.cogs_account_code, 16) || '5010',
            consignor_payable_code:
              cleanText(body.consignor_payable_code, 16) ||
              CONSIGNOR_PAYABLE_CODE,
            created_by: actorUid,
            created_at: nowIso,
          });
          const resultPayload = {
            ok: true,
            business_id: businessId,
            consignment_id: consId,
            action,
            journal_id: res.journal_input.id,
            remit_total_minor: res.remit_total_minor,
            qty_remaining: nextRem,
            status: nextStatus,
          };
          await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
            extraStatements: [
              env.DB.prepare(
                `UPDATE inventory_consignment_lots
                 SET qty_remaining = ?, status = ?, journal_id = ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND branch_id = ?`
              ).bind(
                nextRem,
                nextStatus,
                res.journal_input.id,
                nowIso,
                businessId,
                consId,
                branchId
              ),
              buildMovementInsertStatement(env.DB, {
                id: movId,
                businessId,
                branchId,
                warehouseId,
                skuId,
                category: String(lot.category || 'General'),
                movementType: 'CONSIGNMENT_IN_SALE',
                movementDate: entryDate,
                valuationMethod: loaded.state.method,
                qtyDelta: 0,
                unitCostMinor: agreedRemit,
                totalCostMinor: res.remit_total_minor,
                referenceId: consId,
                journalId: res.journal_input.id,
                idempotencyKey: scopedIdempotencyKey,
                createdBy: actorUid,
                createdAt: nowIso,
              }),
              buildIdempotencyStatement(
                env.DB,
                businessId,
                scopedIdempotencyKey,
                'inventory_consignment_lots',
                consId,
                resultPayload,
                nowIso
              ),
            ],
          });
          return jsonResponse(resultPayload, 201);
        }

        throw new GuardError(
          400,
          'INVALID_CONSIGNMENT_ACTION',
          'action must be OUT_DISPATCH, OUT_SALE, OUT_RETURN, IN_RECEIPT, IN_SALE, or IN_RETURN.'
        );
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 13. Stock Adjustments with mandatory reason + governance rules-engine enforcement
    router.post('/api/v2/inventory/adjustments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(
        env.DB,
        businessId,
        scopedIdempotencyKey
      );
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }

      const entryDate =
        cleanText(body.entry_date, 10) ||
        new Date().toISOString().slice(0, 10);
      const adjId = cleanText(body.adjustment_id, 64) || nextId('adj');
      const qtyDelta = Number(body.qty_delta || 0);
      const reasonCode = String(body.reason_code || '')
        .trim()
        .toUpperCase() as StockAdjustmentReasonCode;
      const reasonNote = cleanText(body.reason_note, 240) || '';
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      try {
        const loaded = await loadSkuValuationState(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          asOfDate: entryDate,
        });

        const res = applyStockAdjustmentToState(loaded.state, {
          adjustment_id: adjId,
          entry_date: entryDate,
          qty_delta: qtyDelta,
          unit_cost_minor:
            body.unit_cost_minor !== undefined
              ? cleanIntMinor(body.unit_cost_minor)
              : undefined,
          lot_or_serial: cleanText(body.lot_or_serial, 80),
          layer_id: cleanText(body.layer_id, 64),
          reason_code: reasonCode,
          reason_note: reasonNote,
          inventory_account_code:
            cleanText(body.inventory_account_code, 16) || '1300',
          gain_account_code:
            cleanText(body.gain_account_code, 16) ||
            (reasonCode === 'OPENING_BALANCE'
              ? OWNER_CAPITAL_CODE
              : INVENTORY_GAIN_RECOVERY_CODE),
          loss_account_code:
            cleanText(body.loss_account_code, 16) || undefined,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          created_by: actorUid,
          now_iso: nowIso,
        });

        const ruleResult = await enforceRules({
          db: env.DB,
          businessId,
          branchId,
          flow: 'stock_adjustment',
          asOfDate: entryDate,
          actorUid,
          actorName: ctx.username,
          actorRole: ctx.role,
          metrics: {
            stock_adjust_abs_units: Math.abs(qtyDelta),
            adjustment_value_minor: res.adjustment_minor,
          },
          entityType: 'inventory_adjustment',
          entityId: adjId,
          summary: `Stock adjustment ${skuId} (${qtyDelta > 0 ? '+' : ''}${qtyDelta}) [${reasonCode}]: ${reasonNote}`,
          amountMinor: res.adjustment_minor,
          payload: {
            sku_id: skuId,
            qty_delta: qtyDelta,
            reason_code: reasonCode,
            reason_note: reasonNote,
          },
          approvalId: cleanText(body.approval_id, 64),
        });

        if (!ruleResult.allowed) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: ruleResult.code || 'APPROVAL_REQUIRED',
                message: ruleResult.message,
              },
              approval: ruleResult.approval || null,
              outcome: ruleResult.outcome,
            },
            ruleResult.status || 409
          );
        }

        const movId = nextId('imov');
        const resultPayload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          adjustment_id: adjId,
          movement_id: movId,
          journal_id: res.journal_input.id,
          method: res.next_state.method,
          qty_delta: res.qty_delta,
          adjustment_minor: res.adjustment_minor,
          reason_code: res.reason_code,
          reason_note: res.reason_note,
          qty_on_hand: res.next_state.qty_on_hand,
          total_value_minor: res.next_state.total_value_minor,
        };

        const extraStatements: D1Statement[] = [
          ...buildLayerSyncStatements(
            env.DB,
            loaded.prevLayers,
            res.next_state,
            nowIso
          ),
          ...buildStockLevelSyncStatements(env.DB, res.next_state, nowIso),
          buildMovementInsertStatement(env.DB, {
            id: movId,
            businessId,
            branchId,
            warehouseId,
            skuId,
            category: res.next_state.category,
            movementType: 'ADJUSTMENT',
            movementDate: entryDate,
            valuationMethod: res.next_state.method,
            qtyDelta: res.qty_delta,
            unitCostMinor: res.next_state.avg_unit_cost_minor,
            totalCostMinor: res.adjustment_minor,
            lotOrSerial: cleanText(body.lot_or_serial, 80),
            reasonCode: res.reason_code,
            reasonNote: res.reason_note,
            referenceId: adjId,
            journalId: res.journal_input.id,
            idempotencyKey: scopedIdempotencyKey,
            createdBy: actorUid,
            createdAt: nowIso,
          }),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'inventory_movements',
            movId,
            resultPayload,
            nowIso
          ),
        ];

        await postJournal(env.DB, res.journal_input, scopedIdempotencyKey, {
          extraStatements,
        });

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'INVENTORY_STOCK_ADJUSTMENT',
          entityType: 'inventory_adjustment',
          entityId: adjId,
          actorUid,
          actorRole: ctx.role,
          payload: {
            sku_id: skuId,
            qty_delta: res.qty_delta,
            adjustment_minor: res.adjustment_minor,
            reason_code: res.reason_code,
            reason_note: res.reason_note,
            journal_id: res.journal_input.id,
          },
          createdAt: nowIso,
        });

        await enqueueAnalyticsAggregateJob(env.DB, {
          event_type: 'INVENTORY_MOVEMENT_POSTED',
          event_id: movId,
          business_id: businessId,
          branch_id: branchId,
          business_date: entryDate,
          lines: [
            {
              sku_id: skuId,
              category: res.next_state.category,
              qty: 0,
              adjusted_qty: res.qty_delta,
            },
          ],
          tx_count_delta: 0,
        });

        return jsonResponse(resultPayload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });
  },
};
