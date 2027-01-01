import {
  JournalPostingError,
  prepareJournalPosting,
  type AccountingPeriodRecord,
  type CoaAccountPostable,
  type PostingJournalInput,
} from '../../../src/shared/accounting/posting.ts';
import {
  validateAndApplyApprovalDecision,
  ApprovalRuleError,
  type ApprovalRecord,
} from '../../../src/shared/governance/approvals.ts';
import {
  InventoryValuationError,
  type InventoryCostLayer,
  type SkuValuationState,
} from '../../../src/shared/inventory/valuation.ts';
import {
  applyReservationTransition,
  buildStocktakePostingPlan,
  buildTransferDispatchPlan,
  buildTransferReceivePlan,
  computeStocktakeLineVariance,
  evaluateReorderRequirement,
  redactBlindStocktakeLines,
  resolveEffectiveReorderRule,
  resolveTransferScope,
  summarizeStocktakeSessionVariances,
  validateNewReservation,
  WarehouseDomainError,
  type StockReservationRecord,
  type StockReservationRefType,
  type StocktakeLineRecord,
  type StocktakeSessionRecord,
  type StocktakeSessionType,
  type StockTransferLineRecord,
  type StockTransferOrderRecord,
  type WarehouseReorderRuleRecord,
  type WarehouseStockProjection,
} from '../../../src/shared/warehouse/transfersAndStocktake.ts';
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
import {
  buildPostingD1Statements,
  ensureBusinessCoa,
} from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { canManageRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import type { WorkerModule } from '../registry.ts';
import { applyStocktakeToBlob, loadBlobSkus, loadWarehouseProducts, type BlobSku } from './blobStock.ts';
import { isMainStockConflict, mainStockConflict, prepareMainStockMove, type MainStockMove } from './mainStock.ts';
import { enqueueAnalyticsAggregateJob } from '../analytics/aggregateJob.ts';
import { loadSkuValuationStates } from '../_shared/skuValuationBatch.ts';
import { buildReservedQtyIncrementStatements } from '../_shared/operationsCommon.ts';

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

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

function resolveLegalEntityId(ctx: BusinessContext, branchId: string): string {
  return ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
}

function effectiveActorUid(ctx: BusinessContext): string {
  return ctx.staff_id || ctx.uid;
}

async function assertWarehouseBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  warehouseId: string
): Promise<void> {
  if (warehouseId === 'default') return;
  const warehouse = await db.prepare(
    'SELECT id FROM warehouses WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1'
  )
    .bind(businessId, warehouseId, branchId)
    .first<{ id: string }>();
  if (!warehouse) {
    throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse was not found in this branch.');
  }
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
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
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
    try {
      if (typeof db.batch === 'function') {
        await db.batch(chunk);
      } else {
        for (const stmt of chunk) {
          await stmt.run();
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('STOCK_RESERVATION_CAPACITY_EXCEEDED')) {
        throw new GuardError(
          409,
          'INSUFFICIENT_AVAILABLE_STOCK',
          'Stock availability changed while reserving. Refresh stock and retry.'
        );
      }
      throw err;
    }
  }
}

function rethrowDomainOrGuard(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof WarehouseDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (err instanceof InventoryValuationError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (err instanceof JournalPostingError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (err instanceof ApprovalRuleError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

interface LoadedWarehouseValuation {
  state: SkuValuationState;
  prevLayers: InventoryCostLayer[];
}

async function loadWarehouseSkuStates(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuIds: string[];
    asOfDate: string;
  }
): Promise<Map<string, LoadedWarehouseValuation>> {
  const loaded = await loadSkuValuationStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: opts.skuIds,
    asOfDate: opts.asOfDate,
    policyLimit: 50,
    standardCostLimit: 20,
    layerLimit: 250,
    excludeDeletedStock: true,
    requireSku: true,
    policyOrderByUpdatedAt: false,
    fallbackAvgWhenNoActiveQty: false,
  });
  return new Map(
    [...loaded.entries()].map(([skuId, value]) => [
      skuId,
      { state: value.state, prevLayers: value.prevLayers },
    ])
  );
}

const isMainLocation = (branchId: string, warehouseId: string) => branchId === 'main' && warehouseId === 'default';

/**
 * Makes the main-location level row match the product before a hold or a move, so the reservation
 * triggers and the valuation see the real figure.
 */
function seedMainLevel(db: Env['DB'], businessId: string, skuId: string, qty: number, nowIso: string): D1Statement {
  return db
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, updated_at)
       VALUES (?, ?, 'main', 'default', ?, ?, ?)
       ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
         qty = excluded.qty, updated_at = excluded.updated_at, deleted_at = NULL`
    )
    .bind(businessId, skuId, qty, qty, nowIso);
}

/** Valuation states for a move, whichever store holds the products. */
async function loadMoveStates(
  db: Env['DB'],
  opts: { businessId: string; branchId: string; warehouseId: string; skuIds: string[]; asOfDate: string }
): Promise<{ states: Map<string, LoadedWarehouseValuation>; fromProducts: boolean }> {
  const catalogue = await loadWarehouseProducts(db, opts.businessId, opts.skuIds);
  // Only the row store can change product stock inside a move's batch.
  if (!catalogue.rowStore) return { states: await loadWarehouseSkuStates(db, opts), fromProducts: false };
  const loaded = await loadSkuValuationStates(db, {
    ...opts,
    categoryOverrides: new Map(catalogue.products.map((p) => [p.id, p.category])),
  });
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  const main = isMainLocation(opts.branchId, opts.warehouseId);
  const states = new Map<string, LoadedWarehouseValuation>();
  for (const [skuId, value] of loaded) {
    const product = products.get(skuId);
    if (!product) continue;
    if (!main) {
      states.set(skuId, { state: value.state, prevLayers: value.prevLayers });
      continue;
    }
    const qty = catalogue.mainStock!.get(skuId) || 0;
    const cost = product.cost_price_minor;
    states.set(skuId, {
      state: {
        ...value.state,
        layers: [],
        next_seq: 1,
        qty_on_hand: qty,
        avg_unit_cost_minor: cost,
        total_value_minor: Math.round(qty * cost),
      },
      prevLayers: [],
    });
  }
  return { states, fromProducts: main };
}

/** Commits a move. When it changes product stock, everything goes in one transaction. */
async function runMove(db: Env['DB'], statements: D1Statement[], mainMove: MainStockMove | null): Promise<void> {
  if (!mainMove || mainMove.statements.length === 0) return runBatches(db, statements);
  try {
    await db.batch!([...mainMove.statements, ...statements]);
  } catch (err) {
    if (isMainStockConflict(err)) throw mainStockConflict();
    throw err;
  }
  await mainMove.after();
}

/** Valuation for a document-stored business: the stock it was counted against, at the cost then. */
async function loadBlobValuationStates(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    asOfDate: string;
    lines: StocktakeLineRecord[];
    blobSkus: BlobSku[];
  }
): Promise<Map<string, LoadedWarehouseValuation>> {
  const loaded = await loadSkuValuationStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: opts.lines.map((line) => line.sku_id),
    asOfDate: opts.asOfDate,
    categoryOverrides: new Map(opts.blobSkus.map((sku) => [sku.id, sku.category ?? null])),
  });
  return new Map(
    opts.lines.map((line) => {
      const state = loaded.get(line.sku_id)!.state;
      const qty = Number(line.system_qty || 0);
      const cost = Number(line.system_unit_cost_minor || 0);
      return [
        line.sku_id,
        {
          state: {
            ...state,
            layers: [],
            next_seq: 1,
            qty_on_hand: qty,
            avg_unit_cost_minor: cost,
            total_value_minor: Math.round(qty * cost),
          },
          prevLayers: [],
        },
      ];
    })
  );
}

async function loadWarehouseSkuState(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuId: string;
    asOfDate: string;
  }
): Promise<LoadedWarehouseValuation> {
  const loaded = await loadWarehouseSkuStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: [opts.skuId],
    asOfDate: opts.asOfDate,
  });
  const state = loaded.get(opts.skuId);
  if (!state) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
  return state;
}

function buildStatePersistStatements(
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
      prev.status !== lyr.status
    ) {
      stmts.push(
        db
          .prepare(
            `UPDATE inventory_cost_layers
             SET remaining_qty = ?, remaining_value_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ? AND warehouse_id = ? AND sku_id = ?`
          )
          .bind(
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
             SET remaining_qty = 0, remaining_value_minor = 0, status = 'EXHAUSTED', updated_at = ?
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

  stmts.push(
    db
      .prepare(
        `INSERT INTO vendor_stock_levels (
          business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
          safety_buffer, reorder_level, reserved_qty, rev, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?)
        ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
          qty = excluded.qty,
          rev = rev + 1,
          updated_at = excluded.updated_at`
      )
      .bind(
        nextState.business_id,
        nextState.sku_id,
        nextState.branch_id,
        nextState.warehouse_id,
        nextState.qty_on_hand,
        nextState.qty_on_hand,
        nowIso
      )
  );

  return stmts;
}

export async function prepareValidatedJournalStatementsBatch(
  db: Env['DB'],
  coa: readonly CoaAccountPostable[],
  entries: Array<{ input: PostingJournalInput; idempotencyKey: string }>
): Promise<D1Statement[][]> {
  if (entries.length === 0) return [];
  const businessId = entries[0].input.business_id;
  if (entries.some(({ input }) => input.business_id !== businessId)) {
    throw new Error('A warehouse journal batch must belong to one business.');
  }
  const { periodYmFromDate } = await import('../../../src/shared/erpAccounting.ts');
  const periodYms = [...new Set(entries.map(({ input }) => periodYmFromDate(input.entry_date)))];
  const periods = new Map<string, AccountingPeriodRecord | null>();
  for (let offset = 0; offset < periodYms.length; offset += 80) {
    const chunk = periodYms.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(', ');
    try {
      const rows = await db.prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym IN (${placeholders})`
      ).bind(businessId, ...chunk).all<AccountingPeriodRecord>();
      for (const row of rows.results || []) periods.set(row.period_ym, row);
    } catch {
      // Preserve the previous per-period fail-open behavior only if the bounded query fails.
      const fallbackPairs = await Promise.all(chunk.map(async (periodYm) => {
        const row = await db.prepare(
          `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
           FROM accounting_periods
           WHERE business_id = ? AND period_ym = ?
           LIMIT 1`
        ).bind(businessId, periodYm).first<AccountingPeriodRecord>().catch(() => null);
        return [periodYm, row] as const;
      }));
      for (const [periodYm, row] of fallbackPairs) periods.set(periodYm, row);
    }
  }

  return entries.map(({ input, idempotencyKey }) => {
    const periodYm = periodYmFromDate(input.entry_date);
    const validated = prepareJournalPosting({
      input,
      idempotencyKey,
      coa,
      period: periods.get(periodYm) || null,
      duplicateKeyExists: false,
    });
    return buildPostingD1Statements(db, validated, { recordSyncIdempotency: false });
  });
}

async function prepareValidatedJournalStatements(
  db: Env['DB'],
  coa: readonly CoaAccountPostable[],
  input: PostingJournalInput,
  idempotencyKey: string
): Promise<D1Statement[]> {
  const { prepareJournalPosting } = await import('../../../src/shared/accounting/posting.ts');
  const { periodYmFromDate } = await import('../../../src/shared/erpAccounting.ts');
  const periodYm = periodYmFromDate(input.entry_date);
  const periodRow = await db
    .prepare(
      `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
       FROM accounting_periods
       WHERE business_id = ? AND period_ym = ?
       LIMIT 1`
    )
    .bind(input.business_id, periodYm)
    .first<Record<string, unknown>>()
    .catch(() => null);

  const validated = prepareJournalPosting({
    input,
    idempotencyKey,
    coa,
    period: periodRow as never,
    duplicateKeyExists: false,
  });

  return buildPostingD1Statements(db, validated, { recordSyncIdempotency: false });
}

export const warehouseModule: WorkerModule = {
  name: 'warehouse_operations',
  register(router) {
    // 1. Multi-warehouse stock + reservations + reorder recommendations
    router.get('/api/v2/warehouse/stock', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const warehouseFilter = cleanText(url.searchParams.get('warehouse_id'), 64);
      const asOfDate = new Date().toISOString().slice(0, 10);

      const [branchesRes, warehousesRes, stockRes, catalogue, rulesRes, reservationsRes, transitRes] =
        await Promise.all([
          env.DB.prepare(
            'SELECT id, code, name, is_default, active FROM branches WHERE business_id = ? AND active = 1 ORDER BY is_default DESC, name ASC LIMIT 50'
          )
            .bind(businessId)
            .all<{ id: string; code: string; name: string; is_default: number; active: number }>(),
          env.DB.prepare(
            'SELECT id, branch_id, code, name, is_default, active FROM warehouses WHERE business_id = ? AND active = 1 ORDER BY is_default DESC, name ASC LIMIT 100'
          )
            .bind(businessId)
            .all<{ id: string; branch_id: string; code: string; name: string; is_default: number; active: number }>(),
          env.DB.prepare(
            `SELECT sku_id, branch_id, warehouse_id, qty, reorder_level, COALESCE(reserved_qty, 0) AS reserved_qty, updated_at
             FROM vendor_stock_levels
             WHERE business_id = ? AND deleted_at IS NULL
             LIMIT 1000`
          )
            .bind(businessId)
            .all<{
              sku_id: string;
              branch_id: string;
              warehouse_id: string;
              qty: number;
              reorder_level: number;
              reserved_qty: number;
              updated_at: string;
            }>(),
          loadWarehouseProducts(env.DB, businessId),
          env.DB.prepare(
            `SELECT * FROM warehouse_reorder_rules
             WHERE business_id = ? AND active = 1
             ORDER BY effective_from DESC
             LIMIT 500`
          )
            .bind(businessId)
            .all<WarehouseReorderRuleRecord>(),
          env.DB.prepare(
            `SELECT * FROM stock_reservations
             WHERE business_id = ? AND status IN ('ACTIVE', 'PARTIAL')
             ORDER BY created_at DESC
             LIMIT 300`
          )
            .bind(businessId)
            .all<StockReservationRecord>(),
          env.DB.prepare(
            `SELECT o.to_branch_id, o.to_warehouse_id, l.sku_id,
                    SUM(MAX(0, l.qty_dispatched - l.qty_received - l.qty_short)) AS in_transit_qty
             FROM stock_transfer_orders o
             JOIN stock_transfer_lines l ON l.transfer_id = o.id AND l.business_id = o.business_id
             WHERE o.business_id = ? AND o.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
             GROUP BY o.to_branch_id, o.to_warehouse_id, l.sku_id
             LIMIT 500`
          )
            .bind(businessId)
            .all<{
              to_branch_id: string;
              to_warehouse_id: string;
              sku_id: string;
              in_transit_qty: number;
            }>(),
        ]);

      const skuMap = new Map(catalogue.products.map((s) => [s.id, s]));
      const whMap = new Map((warehousesRes.results || []).map((w) => [w.id, w]));
      const transitMap = new Map<string, number>();
      for (const t of transitRes.results || []) {
        transitMap.set(
          `${t.to_branch_id}::${t.to_warehouse_id}::${t.sku_id}`,
          Number(t.in_transit_qty || 0)
        );
      }

      // Include every existing stock row plus active default warehouse rows
      const rules = rulesRes.results || [];
      const seenKeys = new Set<string>();
      const projections: WarehouseStockProjection[] = [];

      const pushRow = (row: {
        sku_id: string;
        branch_id: string;
        warehouse_id: string;
        qty: number;
        reserved_qty: number;
        reorder_level: number;
      }) => {
        if (branchFilter && row.branch_id !== branchFilter) return;
        if (warehouseFilter && row.warehouse_id !== warehouseFilter) return;
        const sku = skuMap.get(row.sku_id);
        if (!sku) return;
        const key = `${row.branch_id}::${row.warehouse_id}::${row.sku_id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);

        const inTransitQty = transitMap.get(key) || 0;
        const rule = resolveEffectiveReorderRule(rules, {
          business_id: businessId,
          branch_id: row.branch_id,
          warehouse_id: row.warehouse_id,
          sku_id: row.sku_id,
          as_of_date: asOfDate,
        });
        const evalRes = evaluateReorderRequirement({
          on_hand_qty: row.qty,
          reserved_qty: row.reserved_qty,
          in_transit_in_qty: inTransitQty,
          rule,
          fallback_reorder_level: row.reorder_level || sku.reorder_level || 0,
        });
        const unitCostMinor = Math.max(0, Number(sku.cost_price_minor || 0));
        projections.push({
          business_id: businessId,
          branch_id: row.branch_id,
          warehouse_id: row.warehouse_id,
          warehouse_name: whMap.get(row.warehouse_id)?.name || row.warehouse_id,
          sku_id: row.sku_id,
          sku_code: sku.sku_code,
          sku_name: sku.name,
          barcode: sku.barcode,
          category: sku.category,
          unit: sku.unit,
          on_hand_qty: Number(row.qty || 0),
          reserved_qty: Number(row.reserved_qty || 0),
          available_qty: evalRes.available_qty,
          in_transit_in_qty: inTransitQty,
          unit_cost_minor: unitCostMinor,
          stock_value_minor: Math.round(Number(row.qty || 0) * unitCostMinor),
          reorder_point: evalRes.reorder_point,
          reorder_qty: Number(rule?.reorder_qty ?? evalRes.suggested_order_qty),
          min_qty: Number(rule?.min_qty ?? 0),
          max_qty: rule?.max_qty ?? null,
          needs_reorder: evalRes.needs_reorder,
          suggested_order_qty: evalRes.suggested_order_qty,
        });
      };

      const levels = stockRes.results || [];
      const mainStock = catalogue.mainStock;
      if (mainStock) {
        // The product record carries main-location stock; a level row there only adds holds and reorder level.
        const held = new Map(
          levels.filter((s) => s.branch_id === 'main' && s.warehouse_id === 'default').map((s) => [s.sku_id, s])
        );
        for (const [skuId, qty] of mainStock) {
          const level = held.get(skuId);
          pushRow({
            sku_id: skuId,
            branch_id: 'main',
            warehouse_id: 'default',
            qty,
            reserved_qty: Number(level?.reserved_qty || 0),
            reorder_level: Number(level?.reorder_level || 0),
          });
        }
      }
      for (const s of levels) {
        pushRow(s);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branches: (branchesRes.results || []).filter((row) => !branchFilter || row.id === branchFilter),
        warehouses: (warehousesRes.results || []).filter((row) => !branchFilter || row.branch_id === branchFilter),
        skus: catalogue.products, // Tenant-wide SKU catalogue; stock quantities and warehouse resources are branch-filtered above.
        stock: projections,
        reorder_rules: rules.filter((row) => !branchFilter || row.branch_id === branchFilter || row.branch_id === '*'),
        reservations: (reservationsRes.results || []).filter((row) => !branchFilter || row.branch_id === branchFilter),
      });
    });

    // 2. Create / update warehouse under a branch
    router.post('/api/v2/warehouse/warehouses', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may create or administer warehouses.');
      }
      requirePermission(ctx, 'staff.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const code = cleanText(body.code, 24)?.toUpperCase();
      const name = cleanText(body.name, 80);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_WAREHOUSE', 'Warehouse code and name are required.');
      }
      const warehouseId = cleanText(body.id, 64) || nextId('wh');
      const existingWarehouse = await env.DB.prepare(
        'SELECT branch_id FROM warehouses WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, warehouseId)
        .first<{ branch_id: string }>();
      if (existingWarehouse) {
        const existingBranchId = resolveTenantBranchId(ctx, existingWarehouse.branch_id);
        requirePermission(ctx, 'staff.manage', existingBranchId);
      }
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      const nowIso = new Date().toISOString();

      const payload = {
        ok: true,
        warehouse: {
          business_id: businessId,
          id: warehouseId,
          branch_id: branchId,
          code,
          name,
          is_default: body.is_default ? 1 : 0,
          active: 1,
          created_at: nowIso,
          updated_at: nowIso,
        },
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO warehouses (business_id, id, branch_id, code, name, is_default, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(business_id, id) DO UPDATE SET
             branch_id = excluded.branch_id,
             code = excluded.code,
             name = excluded.name,
             is_default = excluded.is_default,
             active = 1,
             updated_at = excluded.updated_at`
        ).bind(
          businessId,
          warehouseId,
          branchId,
          code,
          name,
          body.is_default ? 1 : 0,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'warehouses',
          warehouseId,
          payload,
          nowIso
        ),
      ];
      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 201);
    });

    // 3. Reorder rules (effective-dated per branch + warehouse + sku)
    router.get('/api/v2/warehouse/reorder-rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const branchClause = branchId ? " AND (branch_id = ? OR branch_id = '*')" : '';
      const res = await env.DB.prepare(
        `SELECT * FROM warehouse_reorder_rules
         WHERE business_id = ?${branchClause}
         ORDER BY effective_from DESC, updated_at DESC
         LIMIT 500`
      )
        .bind(...(branchId ? [businessId, branchId] : [businessId]))
        .all<WarehouseReorderRuleRecord>();
      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId || '__consolidated__', rules: res.results || [] });
    });

    router.post('/api/v2/warehouse/reorder-rules', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
        if (branchId === '*') {
          resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true });
        }
        requirePermission(ctx, 'inventory.adjust', branchId === '*' ? undefined : branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

        const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
        const skuId = cleanText(body.sku_id, 64);
        const effectiveFrom =
          cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
        if (!skuId) {
          throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
        }
        const [sku] = (await loadWarehouseProducts(env.DB, businessId, [skuId])).products;
        if (!sku) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
        }
        if (warehouseId !== 'default' && branchId !== '*') {
          const warehouse = await env.DB.prepare(
            'SELECT id FROM warehouses WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1'
          )
            .bind(businessId, warehouseId, branchId)
            .first<{ id: string }>();
          if (!warehouse) {
            throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse was not found in this branch.');
          }
        }

        const minQty = Math.max(0, Number(body.min_qty ?? 0));
        const reorderPoint = Math.max(0, Number(body.reorder_point ?? 0));
        const reorderQty = Math.max(0, Number(body.reorder_qty ?? 0));
        const maxQty =
          body.max_qty !== undefined && body.max_qty !== null && body.max_qty !== ''
            ? Math.max(0, Number(body.max_qty))
            : null;
        const leadTimeDays = Math.max(0, Math.trunc(Number(body.lead_time_days ?? 0)));
        const verificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const ruleId = cleanText(body.id, 64) || nextId('whr');
        const nowIso = new Date().toISOString();

        const rule: WarehouseReorderRuleRecord = {
          id: ruleId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          sku_id: skuId,
          min_qty: minQty,
          reorder_point: reorderPoint,
          reorder_qty: reorderQty,
          max_qty: maxQty,
          preferred_supplier: cleanText(body.preferred_supplier, 100),
          lead_time_days: leadTimeDays,
          effective_from: effectiveFrom,
          effective_to: cleanText(body.effective_to, 10),
          verification_status: verificationStatus,
          active: body.active === false || body.active === 0 ? 0 : 1,
          note: cleanText(body.note, 200),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, rule };
        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO warehouse_reorder_rules (
              id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point,
              reorder_qty, max_qty, preferred_supplier, lead_time_days, effective_from,
              effective_to, verification_status, active, note, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, warehouse_id, sku_id, effective_from) DO UPDATE SET
              min_qty = excluded.min_qty,
              reorder_point = excluded.reorder_point,
              reorder_qty = excluded.reorder_qty,
              max_qty = excluded.max_qty,
              preferred_supplier = excluded.preferred_supplier,
              lead_time_days = excluded.lead_time_days,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              note = excluded.note,
              updated_at = excluded.updated_at`
          ).bind(
            rule.id,
            rule.business_id,
            rule.branch_id,
            rule.warehouse_id,
            rule.sku_id,
            rule.min_qty,
            rule.reorder_point,
            rule.reorder_qty,
            rule.max_qty,
            rule.preferred_supplier ?? null,
            rule.lead_time_days,
            rule.effective_from,
            rule.effective_to ?? null,
            rule.verification_status,
            rule.active ? 1 : 0,
            rule.note ?? null,
            rule.created_by ?? null,
            rule.created_at,
            rule.updated_at
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'warehouse_reorder_rules',
            rule.id,
            payload,
            nowIso
          ),
        ];

        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 4. Stock reservations (RESERVE / RELEASE / FULFILL)
    router.post('/api/v2/warehouse/reservations', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const action = String(body.action || 'RESERVE').trim().toUpperCase();
        const nowIso = new Date().toISOString();

        if (action === 'RELEASE' || action === 'FULFILL') {
          const reservationId = cleanText(body.reservation_id, 64);
          if (!reservationId) {
            throw new GuardError(400, 'MISSING_RESERVATION_ID', 'reservation_id is required.');
          }
          const existing = await env.DB.prepare(
            'SELECT * FROM stock_reservations WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, reservationId)
            .first<StockReservationRecord>();
          if (!existing) {
            throw new GuardError(404, 'RESERVATION_NOT_FOUND', `Reservation ${reservationId} not found.`);
          }
          const branchId = resolveTenantBranchId(ctx, existing.branch_id);
          requirePermission(ctx, 'inventory.adjust', branchId);
          const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
          const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
          if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

          const transition = applyReservationTransition(existing, {
            action: action === 'RELEASE' ? 'RELEASE' : 'FULFILL',
            qty: body.qty !== undefined ? Number(body.qty) : undefined,
            now_iso: nowIso,
          });

          const payload = { ok: true, reservation: transition.next_reservation };
          const stmts: D1Statement[] = [
            env.DB.prepare(
              `UPDATE stock_reservations
               SET qty_fulfilled = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            ).bind(
              transition.next_reservation.qty_fulfilled,
              transition.next_reservation.status,
              nowIso,
              businessId,
              reservationId,
              branchId
            ),
            env.DB.prepare(
              `UPDATE vendor_stock_levels
               SET reserved_qty = MAX(0, COALESCE(reserved_qty, 0) + ?),
                   updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
            ).bind(
              transition.reserved_qty_delta,
              nowIso,
              businessId,
              existing.sku_id,
              existing.branch_id,
              existing.warehouse_id
            ),
            buildIdempotencyStatement(
              env.DB,
              businessId,
              scopedIdempotencyKey,
              'stock_reservations',
              reservationId,
              payload,
              nowIso
            ),
          ];
          await runBatches(env.DB, stmts);
          return jsonResponse(payload);
        }

        // Create new RESERVE
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
        const skuId = cleanText(body.sku_id, 64);
        const refId = cleanText(body.reference_id, 64);
        const refType = (
          ['SALES_ORDER', 'TRANSFER_ORDER', 'POS_HOLD', 'QUOTE', 'OTHER'].includes(
            String(body.reference_type || '').toUpperCase()
          )
            ? String(body.reference_type).toUpperCase()
            : 'SALES_ORDER'
        ) as StockReservationRefType;
        if (!skuId || !refId) {
          throw new GuardError(400, 'INVALID_RESERVATION', 'sku_id and reference_id are required.');
        }

        const [sku] = (await loadWarehouseProducts(env.DB, businessId, [skuId])).products;
        if (!sku) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
        }
        if (warehouseId !== 'default') {
          const warehouse = await env.DB.prepare(
            'SELECT id FROM warehouses WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1'
          )
            .bind(businessId, warehouseId, branchId)
            .first<{ id: string }>();
          if (!warehouse) {
            throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse was not found in this branch.');
          }
        }

        if (refType === 'SALES_ORDER') {
          const order = await env.DB.prepare(
            'SELECT id FROM sales_orders WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
          )
            .bind(businessId, refId, branchId)
            .first<{ id: string }>();
          if (!order) {
            throw new GuardError(404, 'ORDER_NOT_FOUND', 'Sales order was not found in this branch.');
          }
        } else if (refType === 'QUOTE') {
          const quote = await env.DB.prepare(
            'SELECT id FROM sales_quotations WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
          )
            .bind(businessId, refId, branchId)
            .first<{ id: string }>();
          if (!quote) {
            throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation was not found in this branch.');
          }
        } else if (refType === 'TRANSFER_ORDER') {
          const transfer = await env.DB.prepare(
            'SELECT id FROM stock_transfer_orders WHERE business_id = ? AND id = ? AND from_branch_id = ? LIMIT 1'
          )
            .bind(businessId, refId, branchId)
            .first<{ id: string }>();
          if (!transfer) {
            throw new GuardError(404, 'TRANSFER_NOT_FOUND', 'Transfer order was not found in this branch.');
          }
        } else if (refType === 'POS_HOLD') {
          // No persisted POS-hold entity exists in this project; do not accept an
          // unverifiable parent identifier until that workflow has an owned record.
          throw new GuardError(404, 'POS_HOLD_NOT_FOUND', 'POS hold was not found.');
        }

        const stockRow = await env.DB.prepare(
          `SELECT qty, COALESCE(reserved_qty, 0) AS reserved_qty
           FROM vendor_stock_levels
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
           LIMIT 1`
        )
          .bind(businessId, skuId, branchId, warehouseId)
          .first<{ qty: number; reserved_qty: number }>();

        const holding = await loadWarehouseProducts(env.DB, businessId, [skuId]);
        const mainQty =
          holding.rowStore && isMainLocation(branchId, warehouseId) ? holding.mainStock!.get(skuId) : undefined;
        const validation = validateNewReservation({
          on_hand_qty: Number(mainQty ?? stockRow?.qty ?? 0),
          already_reserved_qty: Number(stockRow?.reserved_qty || 0),
          requested_qty: Number(body.qty || 0),
        });

        const reservation: StockReservationRecord = {
          id: nextId('resv'),
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          sku_id: skuId,
          reference_type: refType,
          reference_id: refId,
          qty_reserved: validation.qty_reserved,
          qty_fulfilled: 0,
          status: 'ACTIVE',
          expires_at: cleanText(body.expires_at, 32),
          note: cleanText(body.note, 200),
          created_by: effectiveActorUid(ctx),
          idempotency_key: scopedIdempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = {
          ok: true,
          reservation,
          available_after: validation.available_after,
        };

        const stmts: D1Statement[] = [
          ...(mainQty === undefined ? [] : [seedMainLevel(env.DB, businessId, skuId, mainQty, nowIso)]),
          env.DB.prepare(
            `INSERT INTO stock_reservations (
              id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
              qty_reserved, qty_fulfilled, status, expires_at, note, created_by,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
          ).bind(
            reservation.id,
            reservation.business_id,
            reservation.branch_id,
            reservation.warehouse_id,
            reservation.sku_id,
            reservation.reference_type,
            reservation.reference_id,
            reservation.qty_reserved,
            reservation.expires_at ?? null,
            reservation.note ?? null,
            reservation.created_by ?? null,
            reservation.idempotency_key,
            reservation.created_at,
            reservation.updated_at
          ),
          env.DB.prepare(
            `UPDATE vendor_stock_levels
             SET reserved_qty = COALESCE(reserved_qty, 0) + ?, updated_at = ?, rev = rev + 1
             WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
          ).bind(
            reservation.qty_reserved,
            nowIso,
            businessId,
            skuId,
            branchId,
            warehouseId
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stock_reservations',
            reservation.id,
            payload,
            nowIso
          ),
        ];

        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 5. Transfer Orders: list & create DRAFT
    router.get('/api/v2/warehouse/transfers', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const statusFilter = cleanText(url.searchParams.get('status'), 32);
      const branchClause = branchId ? ' AND (from_branch_id = ? OR to_branch_id = ?)' : '';
      const baseBindings = branchId ? [businessId, branchId, branchId] : [businessId];

      const ordersRes = statusFilter
        ? await env.DB.prepare(
            `SELECT * FROM stock_transfer_orders
             WHERE business_id = ?${branchClause} AND status = ?
             ORDER BY transfer_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(...(branchId ? [businessId, branchId, branchId, statusFilter] : [businessId, statusFilter]))
            .all<StockTransferOrderRecord>()
        : await env.DB.prepare(
            `SELECT * FROM stock_transfer_orders
             WHERE business_id = ?${branchClause}
             ORDER BY transfer_date DESC, created_at DESC
             LIMIT 100`
          )
            .bind(...baseBindings)
            .all<StockTransferOrderRecord>();

      const orders = ordersRes.results || [];
      const linesRes =
        orders.length > 0
          ? await env.DB.prepare(
              `SELECT * FROM stock_transfer_lines
               WHERE business_id = ?
               ORDER BY updated_at DESC
               LIMIT 1000`
            )
              .bind(businessId)
              .all<StockTransferLineRecord>()
          : { results: [] as StockTransferLineRecord[] };

      const linesByTransfer = new Map<string, StockTransferLineRecord[]>();
      for (const ln of linesRes.results || []) {
        const list = linesByTransfer.get(ln.transfer_id) || [];
        list.push(ln);
        linesByTransfer.set(ln.transfer_id, list);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId || '__consolidated__',
        transfers: orders.map((o) => ({
          ...o,
          lines: linesByTransfer.get(o.id) || [],
        })),
      });
    });

    router.post('/api/v2/warehouse/transfers', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const fromBranchId = resolveBranchId(ctx, body.from_branch_id);
        const toBranchId = resolveBranchId(ctx, body.to_branch_id);
        requirePermission(ctx, 'inventory.adjust', fromBranchId);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const scopedIdempotencyKey = `${fromBranchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

        const fromWarehouseId = cleanText(body.from_warehouse_id, 64) || 'default';
        const toWarehouseId = cleanText(body.to_warehouse_id, 64) || 'default';
        await assertWarehouseBranch(env.DB, businessId, fromBranchId, fromWarehouseId);
        await assertWarehouseBranch(env.DB, businessId, toBranchId, toWarehouseId);
        const scope = resolveTransferScope(
          fromBranchId,
          fromWarehouseId,
          toBranchId,
          toWarehouseId
        );

        const rawLines = Array.isArray(body.lines) ? body.lines : [];
        if (rawLines.length === 0 || rawLines.length > 50) {
          throw new GuardError(400, 'INVALID_LINES', 'Transfer must have between 1 and 50 lines.');
        }

        const nowIso = new Date().toISOString();
        const transferId = nextId('trf');
        const transferNo =
          cleanText(body.transfer_no, 40) ||
          `TRF-${nowIso.slice(2, 10).replace(/-/g, '')}-${transferId.slice(-4).toUpperCase()}`;
        const transferDate = cleanText(body.transfer_date, 10) || nowIso.slice(0, 10);
        const autoReserve = body.reserve_stock !== false;

        const lineSkuIds = rawLines.map((item) => cleanText((item as Record<string, unknown>).sku_id, 64) || '');
        const catalogue = await loadWarehouseProducts(env.DB, businessId, lineSkuIds);
        const skuMap = new Map(catalogue.products.map((s) => [s.id, s]));

        const stockRes = await env.DB.prepare(
          `SELECT sku_id, qty, COALESCE(reserved_qty, 0) AS reserved_qty
           FROM vendor_stock_levels
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
           LIMIT 1000`
        )
          .bind(businessId, fromBranchId, fromWarehouseId)
          .all<{ sku_id: string; qty: number; reserved_qty: number }>();
        const srcStockMap = new Map((stockRes.results || []).map((s) => [s.sku_id, s]));
        const fromMain = catalogue.rowStore && isMainLocation(fromBranchId, fromWarehouseId);
        if (fromMain) {
          for (const [skuId, qty] of catalogue.mainStock!) {
            srcStockMap.set(skuId, { sku_id: skuId, qty, reserved_qty: Number(srcStockMap.get(skuId)?.reserved_qty || 0) });
          }
        }

        const lines: StockTransferLineRecord[] = [];
        const stmts: D1Statement[] = [];
        const reservationIds: string[] = [];
        const reservationRows: Array<{
          id: string;
          skuId: string;
          qty: number;
          idempotencyKey: string;
        }> = [];
        const reservedQtyBySku = new Map<string, number>();
        let totalReqQty = 0;

        for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
          const item = rawLines[lineIndex];
          const rec = item as Record<string, unknown>;
          const skuId = cleanText(rec.sku_id, 64);
          const qtyReq = Number(rec.qty_requested ?? rec.qty ?? 0);
          if (!skuId || !Number.isFinite(qtyReq) || qtyReq <= 0) {
            throw new GuardError(400, 'INVALID_LINE', 'Each transfer line needs a valid sku_id and qty > 0.');
          }
          const sku = skuMap.get(skuId);
          if (!sku) {
            throw new GuardError(404, 'SKU_NOT_FOUND', `SKU ${skuId} not found.`);
          }
          const srcStock = srcStockMap.get(skuId) || { qty: 0, reserved_qty: 0 };

          if (autoReserve) {
            const val = validateNewReservation({
              on_hand_qty: srcStock.qty,
              already_reserved_qty: srcStock.reserved_qty,
              requested_qty: qtyReq,
            });
            srcStock.reserved_qty = val.reserved_after;
            const resvId = nextId('resv');
            reservationIds.push(resvId);
            reservationRows.push({
              id: resvId,
              skuId,
              qty: val.qty_reserved,
              idempotencyKey: `${scopedIdempotencyKey}:resv:${skuId}:${lineIndex}`,
            });
            reservedQtyBySku.set(
              skuId,
              (reservedQtyBySku.get(skuId) || 0) + val.qty_reserved
            );
          }

          totalReqQty += qtyReq;
          const lineId = nextId('trfl');
          const ln: StockTransferLineRecord = {
            id: lineId,
            transfer_id: transferId,
            business_id: businessId,
            sku_id: skuId,
            sku_name: sku.name,
            barcode: sku.barcode,
            qty_requested: qtyReq,
            qty_dispatched: 0,
            qty_received: 0,
            qty_short: 0,
            unit_cost_minor: Math.max(0, Number(sku.cost_price_minor || 0)),
            dispatched_value_minor: 0,
            received_value_minor: 0,
            shortage_value_minor: 0,
            lot_or_serial: cleanText(rec.lot_or_serial, 64),
            expiry_date: cleanText(rec.expiry_date, 10),
            updated_at: nowIso,
          };
          lines.push(ln);
          stmts.push(
            env.DB.prepare(
              `INSERT INTO stock_transfer_lines (
                id, transfer_id, business_id, sku_id, sku_name, barcode,
                qty_requested, qty_dispatched, qty_received, qty_short,
                unit_cost_minor, dispatched_value_minor, received_value_minor, shortage_value_minor,
                lot_or_serial, expiry_date, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 0, 0, 0, ?, ?, ?)`
            ).bind(
              ln.id,
              ln.transfer_id,
              ln.business_id,
              ln.sku_id,
              ln.sku_name,
              ln.barcode ?? null,
              ln.qty_requested,
              ln.unit_cost_minor,
              ln.lot_or_serial ?? null,
              ln.expiry_date ?? null,
              ln.updated_at
            )
          );
        }

        const order: StockTransferOrderRecord = {
          id: transferId,
          business_id: businessId,
          transfer_no: transferNo,
          transfer_scope: scope,
          from_branch_id: fromBranchId,
          from_warehouse_id: fromWarehouseId,
          to_branch_id: toBranchId,
          to_warehouse_id: toWarehouseId,
          status: 'DRAFT',
          transfer_date: transferDate,
          expected_arrival_date: cleanText(body.expected_arrival_date, 10),
          total_requested_qty: totalReqQty,
          total_dispatched_qty: 0,
          total_received_qty: 0,
          total_short_qty: 0,
          total_cost_minor: 0,
          received_cost_minor: 0,
          shortage_loss_minor: 0,
          reservation_ids_json: reservationIds.length > 0 ? JSON.stringify(reservationIds) : null,
          notes: cleanText(body.notes, 240),
          created_by: effectiveActorUid(ctx),
          idempotency_key: scopedIdempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, transfer: { ...order, lines } };
        stmts.unshift(
          env.DB.prepare(
            `INSERT INTO stock_transfer_orders (
              id, business_id, transfer_no, transfer_scope, from_branch_id, from_warehouse_id,
              to_branch_id, to_warehouse_id, status, transfer_date, expected_arrival_date,
              total_requested_qty, total_dispatched_qty, total_received_qty, total_short_qty,
              total_cost_minor, received_cost_minor, shortage_loss_minor,
              reservation_ids_json, notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?)`
          ).bind(
            order.id,
            order.business_id,
            order.transfer_no,
            order.transfer_scope,
            order.from_branch_id,
            order.from_warehouse_id,
            order.to_branch_id,
            order.to_warehouse_id,
            order.transfer_date,
            order.expected_arrival_date ?? null,
            order.total_requested_qty,
            order.reservation_ids_json ?? null,
            order.notes ?? null,
            order.created_by ?? null,
            order.idempotency_key,
            order.created_at,
            order.updated_at
          )
        );

        const reservationStmts: D1Statement[] = [];
        for (let offset = 0; offset < reservationRows.length; offset += 6) {
          const chunk = reservationRows.slice(offset, offset + 6);
          const valuesSql = chunk
            .map(() => "(?, ?, ?, ?, ?, 'TRANSFER_ORDER', ?, ?, 0, 'ACTIVE', ?, ?, ?, ?, ?)")
            .join(', ');
          reservationStmts.push(
            env.DB
              .prepare(
                `INSERT INTO stock_reservations (
                  id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
                  qty_reserved, qty_fulfilled, status, note, created_by, idempotency_key, created_at, updated_at
                ) VALUES ${valuesSql}`
              )
              .bind(
                ...chunk.flatMap((row) => [
                  row.id,
                  businessId,
                  fromBranchId,
                  fromWarehouseId,
                  row.skuId,
                  transferId,
                  row.qty,
                  `Transfer ${transferNo}`,
                  effectiveActorUid(ctx),
                  row.idempotencyKey,
                  nowIso,
                  nowIso,
                ])
              )
          );
        }
        reservationStmts.push(
          ...buildReservedQtyIncrementStatements(env.DB, {
            businessId,
            branchId: fromBranchId,
            warehouseId: fromWarehouseId,
            quantitiesBySku: reservedQtyBySku,
            nowIso,
            incrementRev: true,
          })
        );
        if (reservationStmts.length > 0) {
          if (fromMain) {
            reservationStmts.unshift(
              ...[...reservedQtyBySku.keys()].map((skuId) =>
                seedMainLevel(env.DB, businessId, skuId, catalogue.mainStock!.get(skuId) || 0, nowIso)
              )
            );
          }
          stmts.splice(1, 0, ...reservationStmts);
        }

        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stock_transfer_orders',
            order.id,
            payload,
            nowIso
          )
        );

        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 6. Dispatch Transfer Order (DRAFT -> IN_TRANSIT, post Dr 1320 / Cr 1300)
    router.post('/api/v2/warehouse/transfers/:id/dispatch', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const transferId = params.id;
        const [order, linesRes, coa] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM stock_transfer_orders WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, transferId)
            .first<StockTransferOrderRecord>(),
          env.DB.prepare(
            'SELECT * FROM stock_transfer_lines WHERE business_id = ? AND transfer_id = ? LIMIT 100'
          )
            .bind(businessId, transferId)
            .all<StockTransferLineRecord>(),
          ensureBusinessCoa(env.DB, businessId),
        ]);
        if (!order) {
          throw new GuardError(404, 'TRANSFER_NOT_FOUND', `Transfer ${transferId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, order.from_branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        await assertWarehouseBranch(env.DB, businessId, branchId, order.from_warehouse_id);

        const nowIso = new Date().toISOString();
        const dispatchDate = cleanText(body.dispatch_date, 10) || nowIso.slice(0, 10);
        const lines = linesRes.results || [];

        const source = await loadMoveStates(env.DB, {
          businessId,
          branchId: order.from_branch_id,
          warehouseId: order.from_warehouse_id,
          skuIds: lines.map((ln) => ln.sku_id),
          asOfDate: dispatchDate,
        });
        const loadedStates = lines.map((ln) => {
          const loaded = source.states.get(ln.sku_id);
          if (!loaded) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
          return loaded;
        });

        const plan = buildTransferDispatchPlan({
          transfer: order,
          lines: lines.map((ln, idx) => ({
            line: ln,
            source_state: loadedStates[idx].state,
          })),
          dispatch_date: dispatchDate,
          legal_entity_id: resolveLegalEntityId(ctx, order.from_branch_id),
          created_by: effectiveActorUid(ctx),
          now_iso: nowIso,
        });

        const stmts: D1Statement[] = [];
        stmts.push(
          ...(await prepareValidatedJournalStatements(
            env.DB,
            coa,
            plan.journal_input,
            `${scopedIdempotencyKey}:j_disp`
          ))
        );

        for (let i = 0; i < plan.line_results.length; i += 1) {
          const lr = plan.line_results[i];
          const prev = loadedStates[i];
          stmts.push(...buildStatePersistStatements(env.DB, prev.prevLayers, lr.next_source_state, nowIso));
          stmts.push(
            env.DB.prepare(
              `UPDATE stock_transfer_lines
               SET qty_dispatched = ?, unit_cost_minor = ?, dispatched_value_minor = ?, updated_at = ?
               WHERE business_id = ? AND transfer_id = ? AND id = ?`
            ).bind(
              lr.qty_dispatched,
              lr.unit_cost_minor,
              lr.dispatched_value_minor,
              nowIso,
              businessId,
              order.id,
              lr.line_id
            ),
            env.DB.prepare(
              `INSERT INTO inventory_movements (
                id, business_id, branch_id, warehouse_id, sku_id, category, movement_type,
                movement_date, valuation_method, qty_delta, unit_cost_minor, total_cost_minor,
                reference_id, journal_id, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'GIT_DISPATCH', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('imv'),
              businessId,
              order.from_branch_id,
              order.from_warehouse_id,
              lr.sku_id,
              prev.state.category,
              dispatchDate,
              prev.state.method,
              -lr.qty_dispatched,
              lr.unit_cost_minor,
              lr.dispatched_value_minor,
              order.id,
              plan.journal_input.id!,
              `${scopedIdempotencyKey}:mv:${lr.sku_id}`,
              effectiveActorUid(ctx),
              nowIso
            )
          );
        }

        // Release / fulfill active transfer reservations on source warehouse
        const activeResvs = await env.DB.prepare(
          `SELECT * FROM stock_reservations
           WHERE business_id = ? AND branch_id = ? AND reference_type = 'TRANSFER_ORDER' AND reference_id = ? AND status IN ('ACTIVE', 'PARTIAL')
           LIMIT 100`
        )
          .bind(businessId, branchId, order.id)
          .all<StockReservationRecord>();
        for (const resv of activeResvs.results || []) {
          const tr = applyReservationTransition(resv, { action: 'FULFILL', now_iso: nowIso });
          stmts.push(
            env.DB.prepare(
              `UPDATE stock_reservations SET qty_fulfilled = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ? AND reference_type = 'TRANSFER_ORDER' AND reference_id = ?`
            ).bind(
              tr.next_reservation.qty_fulfilled,
              tr.next_reservation.status,
              nowIso,
              businessId,
              resv.id,
              branchId,
              order.id
            ),
            env.DB.prepare(
              `UPDATE vendor_stock_levels
               SET reserved_qty = MAX(0, COALESCE(reserved_qty, 0) + ?), updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
            ).bind(
              tr.reserved_qty_delta,
              nowIso,
              businessId,
              resv.sku_id,
              resv.branch_id,
              resv.warehouse_id
            )
          );
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE stock_transfer_orders
             SET status = 'IN_TRANSIT',
                 dispatched_at = ?,
                 dispatched_by = ?,
                 total_dispatched_qty = ?,
                 total_cost_minor = ?,
                 dispatch_journal_id = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND from_branch_id = ?`
          ).bind(
            nowIso,
            effectiveActorUid(ctx),
            plan.total_dispatched_qty,
            plan.total_cost_minor,
            plan.journal_input.id!,
            nowIso,
            businessId,
            order.id,
            branchId
          )
        );

        const payload = {
          ok: true,
          transfer_id: order.id,
          status: 'IN_TRANSIT',
          total_dispatched_qty: plan.total_dispatched_qty,
          total_cost_minor: plan.total_cost_minor,
          journal_id: plan.journal_input.id!,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stock_transfer_orders',
            order.id,
            payload,
            nowIso
          )
        );

        const mainMove = source.fromProducts
          ? await prepareMainStockMove(
              env.DB,
              businessId,
              plan.line_results.map((lr) => ({ sku_id: lr.sku_id, qty_delta: -lr.qty_dispatched })),
              nowIso
            )
          : null;
        await runMove(env.DB, stmts, mainMove);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: order.from_branch_id,
          eventType: 'TRANSFER_DISPATCHED',
          entityType: 'stock_transfer_order',
          entityId: order.id,
          actorUid: effectiveActorUid(ctx),
          actorRole: ctx.role,
          payload: {
            transfer_no: order.transfer_no,
            total_cost_minor: plan.total_cost_minor,
            journal_id: plan.journal_input.id!,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 7. Receive Transfer Order (IN_TRANSIT/PARTIALLY_RECEIVED -> PARTIALLY_RECEIVED/RECEIVED)
    router.post('/api/v2/warehouse/transfers/:id/receive', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);
        const transferId = params.id;
        const [order, linesRes, coa] = await Promise.all([
          env.DB.prepare(
            'SELECT * FROM stock_transfer_orders WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, transferId)
            .first<StockTransferOrderRecord>(),
          env.DB.prepare(
            'SELECT * FROM stock_transfer_lines WHERE business_id = ? AND transfer_id = ? LIMIT 100'
          )
            .bind(businessId, transferId)
            .all<StockTransferLineRecord>(),
          ensureBusinessCoa(env.DB, businessId),
        ]);
        if (!order) {
          throw new GuardError(404, 'TRANSFER_NOT_FOUND', `Transfer ${transferId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, order.to_branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        await assertWarehouseBranch(env.DB, businessId, branchId, order.to_warehouse_id);

        const allLines = linesRes.results || [];
        const lineById = new Map(allLines.map((l) => [l.id, l]));
        const lineBySku = new Map(allLines.map((l) => [l.sku_id, l]));

        const reqItems: Array<Record<string, unknown>> = Array.isArray(body.lines)
          ? (body.lines as Array<Record<string, unknown>>)
          : allLines
              .map((l) => ({
                line_id: l.id,
                qty_received: Math.max(0, l.qty_dispatched - l.qty_received - l.qty_short),
                qty_short: 0,
              }))
              .filter((r) => r.qty_received > 0);

        const nowIso = new Date().toISOString();
        const receiveDate = cleanText(body.receive_date, 10) || nowIso.slice(0, 10);

        const resolvedReceiveInputs: Array<{
          line: StockTransferLineRecord;
          loaded: LoadedWarehouseValuation;
          qty_received: number;
          qty_short: number;
        }> = [];

        const resolvedReceiveItems = reqItems.map((raw) => {
          const line =
            (typeof raw.line_id === 'string' && lineById.get(raw.line_id)) ||
            (typeof raw.sku_id === 'string' && lineBySku.get(raw.sku_id));
          if (!line) {
            throw new GuardError(404, 'TRANSFER_LINE_NOT_FOUND', 'Transfer line not found.');
          }
          return {
            line,
            qty_received: Number(raw.qty_received ?? 0),
            qty_short: Number(raw.qty_short ?? 0),
          };
        });
        const destination = await loadMoveStates(env.DB, {
          businessId,
          branchId: order.to_branch_id,
          warehouseId: order.to_warehouse_id,
          skuIds: resolvedReceiveItems.map((item) => item.line.sku_id),
          asOfDate: receiveDate,
        });
        const loadedBySku = destination.states;
        for (const item of resolvedReceiveItems) {
          const loaded = loadedBySku.get(item.line.sku_id);
          if (!loaded) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
          }
          resolvedReceiveInputs.push({ ...item, loaded });
        }

        const plan = buildTransferReceivePlan({
          transfer: order,
          all_lines: allLines,
          receive_items: resolvedReceiveInputs.map((r) => ({
            line: r.line,
            dest_state: r.loaded.state,
            qty_received: r.qty_received,
            qty_short: r.qty_short,
          })),
          receive_date: receiveDate,
          from_legal_entity_id: resolveLegalEntityId(ctx, order.from_branch_id),
          to_legal_entity_id: resolveLegalEntityId(ctx, order.to_branch_id),
          created_by: effectiveActorUid(ctx),
          now_iso: nowIso,
        });

        const stmts: D1Statement[] = [];
        const newJournalIds = plan.journals.map((journal) => journal.journal_input.id!);
        const journalStatements = await prepareValidatedJournalStatementsBatch(
          env.DB,
          coa,
          plan.journals.map((journal, jIdx) => ({
            input: journal.journal_input,
            idempotencyKey: `${scopedIdempotencyKey}:j_rcv:${jIdx}`,
          }))
        );
        for (const statements of journalStatements) stmts.push(...statements);

        const lastStateIndexBySku = new Map<string, number>();
        for (let i = 0; i < plan.line_updates.length; i += 1) {
          const lu = plan.line_updates[i];
          if (lu.qty_received_delta > 0) lastStateIndexBySku.set(lu.sku_id, i);
        }
        for (const [skuId, index] of lastStateIndexBySku) {
          const loaded = loadedBySku.get(skuId);
          if (loaded) {
            stmts.push(
              ...buildStatePersistStatements(
                env.DB,
                loaded.prevLayers,
                plan.line_updates[index].next_dest_state,
                nowIso
              )
            );
          }
        }

        for (let i = 0; i < plan.line_updates.length; i += 1) {
          const lu = plan.line_updates[i];
          const prev = resolvedReceiveInputs[i].loaded;
          stmts.push(
            env.DB.prepare(
              `UPDATE stock_transfer_lines
               SET qty_received = ?,
                   qty_short = ?,
                   received_value_minor = received_value_minor + ?,
                   shortage_value_minor = shortage_value_minor + ?,
                   updated_at = ?
               WHERE business_id = ? AND transfer_id = ? AND id = ?`
            ).bind(
              lu.new_qty_received,
              lu.new_qty_short,
              lu.received_value_minor,
              lu.shortage_value_minor,
              nowIso,
              businessId,
              order.id,
              lu.line_id
            ),
            env.DB.prepare(
              `INSERT INTO inventory_movements (
                id, business_id, branch_id, warehouse_id, sku_id, category, movement_type,
                movement_date, valuation_method, qty_delta, unit_cost_minor, total_cost_minor,
                variance_minor, reference_id, journal_id, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'GIT_RECEIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('imv'),
              businessId,
              order.to_branch_id,
              order.to_warehouse_id,
              lu.sku_id,
              prev.state.category,
              receiveDate,
              prev.state.method,
              lu.qty_received_delta,
              lu.qty_received_delta > 0 ? Math.round(lu.received_value_minor / lu.qty_received_delta) : 0,
              lu.received_value_minor,
              lu.shortage_value_minor,
              order.id,
              newJournalIds[newJournalIds.length - 1] || null,
              `${scopedIdempotencyKey}:mv:${lu.sku_id}`,
              effectiveActorUid(ctx),
              nowIso
            )
          );
        }

        const prevJournalIds = (() => {
          try {
            const p = order.receive_journal_ids_json ? JSON.parse(order.receive_journal_ids_json) : [];
            return Array.isArray(p) ? (p as string[]) : [];
          } catch {
            return [];
          }
        })();
        const mergedJournalIds = [...prevJournalIds, ...newJournalIds];

        stmts.push(
          env.DB.prepare(
            `UPDATE stock_transfer_orders
             SET status = ?,
                 received_at = CASE WHEN ? = 'RECEIVED' THEN ? ELSE received_at END,
                 received_by = ?,
                 total_received_qty = total_received_qty + ?,
                 total_short_qty = total_short_qty + ?,
                 received_cost_minor = received_cost_minor + ?,
                 shortage_loss_minor = shortage_loss_minor + ?,
                 receive_journal_ids_json = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND to_branch_id = ?`
          ).bind(
            plan.next_status,
            plan.next_status,
            nowIso,
            effectiveActorUid(ctx),
            plan.total_received_qty_delta,
            plan.total_short_qty_delta,
            plan.received_value_minor,
            plan.shortage_loss_minor,
            JSON.stringify(mergedJournalIds),
            nowIso,
            businessId,
            order.id,
            branchId
          )
        );

        const payload = {
          ok: true,
          transfer_id: order.id,
          status: plan.next_status,
          received_value_minor: plan.received_value_minor,
          shortage_loss_minor: plan.shortage_loss_minor,
          journal_ids: newJournalIds,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stock_transfer_orders',
            order.id,
            payload,
            nowIso
          )
        );

        const mainMove = destination.fromProducts
          ? await prepareMainStockMove(
              env.DB,
              businessId,
              plan.line_updates.map((lu) => ({ sku_id: lu.sku_id, qty_delta: lu.qty_received_delta })),
              nowIso
            )
          : null;
        await runMove(env.DB, stmts, mainMove);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: order.to_branch_id,
          eventType: 'TRANSFER_RECEIVED',
          entityType: 'stock_transfer_order',
          entityId: order.id,
          actorUid: effectiveActorUid(ctx),
          actorRole: ctx.role,
          payload: {
            transfer_no: order.transfer_no,
            status: plan.next_status,
            received_value_minor: plan.received_value_minor,
            shortage_loss_minor: plan.shortage_loss_minor,
          },
          createdAt: nowIso,
        });

        if (plan.line_updates.length > 0) {
          await enqueueAnalyticsAggregateJob(env.DB, {
            event_type: 'INVENTORY_MOVEMENT_POSTED',
            event_id: `trf_rcv_${order.id}_${scopedIdempotencyKey}`,
            business_id: businessId,
            branch_id: order.to_branch_id,
            business_date: receiveDate,
            lines: plan.line_updates.map((lu, idx) => {
              const prev = resolvedReceiveInputs[idx]?.loaded;
              return {
                sku_id: lu.sku_id,
                category: prev?.state.category || 'General',
                qty: 0,
                restocked_qty: lu.qty_received_delta,
              };
            }),
            tx_count_delta: 0,
          });
        }

        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 8. Stocktake & Cycle-Count Sessions: list (with blind redaction!)
    router.get('/api/v2/warehouse/stocktakes', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const [sessionsRes, linesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM stocktake_sessions
           WHERE business_id = ?${branchClause}
           ORDER BY count_date DESC, created_at DESC
           LIMIT 50`
        )
          .bind(...(branchId ? [businessId, branchId] : [businessId]))
          .all<StocktakeSessionRecord>(),
        env.DB.prepare(
          `SELECT * FROM stocktake_lines
           WHERE business_id = ? AND session_id IN (
             SELECT id FROM stocktake_sessions WHERE business_id = ?${branchClause}
           )
           ORDER BY sku_name ASC
           LIMIT 1000`
        )
          .bind(...(branchId ? [businessId, businessId, branchId] : [businessId, businessId]))
          .all<StocktakeLineRecord>(),
      ]);

      const linesBySession = new Map<string, StocktakeLineRecord[]>();
      for (const ln of linesRes.results || []) {
        const list = linesBySession.get(ln.session_id) || [];
        list.push(ln);
        linesBySession.set(ln.session_id, list);
      }

      const sessions = (sessionsRes.results || []).map((sess) => ({
        ...sess,
        blind_count: Boolean(sess.blind_count),
        lines: redactBlindStocktakeLines(sess, linesBySession.get(sess.id) || []),
      }));

      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId || '__consolidated__', sessions });
    });

    // 9. Create Stocktake or Cycle-Count Session (snapshot system qty for blind/open count)
    router.post('/api/v2/warehouse/stocktakes', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
        await assertWarehouseBranch(env.DB, businessId, branchId, warehouseId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        const sessionType: StocktakeSessionType =
          String(body.session_type || 'CYCLE_COUNT').toUpperCase() === 'FULL'
            ? 'FULL'
            : 'CYCLE_COUNT';
        const blindCount = body.blind_count !== false && body.blind_count !== 0;
        const nowIso = new Date().toISOString();
        const countDate = cleanText(body.count_date, 10) || nowIso.slice(0, 10);
        const requestedSkuIds = Array.isArray(body.sku_ids)
          ? (body.sku_ids as unknown[]).map((s) => String(s || '').trim()).filter(Boolean)
          : [];

        const blobSkus = await loadBlobSkus(env.DB, businessId, branchId, warehouseId, requestedSkuIds);
        const [skusRes, stockRes] = blobSkus
          ? [
              {
                results: blobSkus.map((sku) => ({
                  id: sku.id,
                  name: sku.name || sku.id,
                  barcode: sku.barcode || null,
                  cost_price_minor: Math.round(Number(sku.cost_price || 0) * 100),
                })),
              },
              { results: blobSkus.map((sku) => ({ sku_id: sku.id, qty: Number(sku.units_remaining || 0) })) },
            ]
          : await Promise.all([
              env.DB.prepare(
                'SELECT id, name, barcode, cost_price_minor FROM vendor_skus WHERE business_id = ? AND deleted_at IS NULL LIMIT 500'
              )
                .bind(businessId)
                .all<{ id: string; name: string; barcode: string | null; cost_price_minor: number }>(),
              env.DB.prepare(
                `SELECT sku_id, qty FROM vendor_stock_levels
                 WHERE business_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
                 LIMIT 500`
              )
                .bind(businessId, branchId, warehouseId)
                .all<{ sku_id: string; qty: number }>(),
            ]);

        const stockMap = new Map((stockRes.results || []).map((s) => [s.sku_id, Number(s.qty || 0)]));
        const targetSkus = (skusRes.results || []).filter((sku) => {
          if (requestedSkuIds.length > 0) return requestedSkuIds.includes(sku.id);
          return stockMap.has(sku.id) || sessionType === 'FULL';
        });
        if (targetSkus.length === 0) {
          throw new GuardError(400, 'NO_SKUS_FOR_COUNT', 'No SKUs found for this warehouse stocktake.');
        }

        const sessionId = nextId('stk');
        const sessionNo =
          cleanText(body.session_no, 40) ||
          `${sessionType === 'FULL' ? 'ST' : 'CC'}-${countDate.replace(/-/g, '')}-${sessionId.slice(-4).toUpperCase()}`;

        const session: StocktakeSessionRecord = {
          id: sessionId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          session_no: sessionNo,
          session_type: sessionType,
          blind_count: blindCount ? 1 : 0,
          status: 'COUNTING',
          count_date: countDate,
          total_variance_qty: 0,
          total_gain_minor: 0,
          total_loss_minor: 0,
          net_variance_minor: 0,
          notes: cleanText(body.notes, 240),
          idempotency_key: scopedIdempotencyKey,
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        };

        const rawLines: StocktakeLineRecord[] = [];
        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO stocktake_sessions (
              id, business_id, branch_id, warehouse_id, session_no, session_type, blind_count,
              status, count_date, total_variance_qty, total_gain_minor, total_loss_minor, net_variance_minor,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'COUNTING', ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
          ).bind(
            session.id,
            session.business_id,
            session.branch_id,
            session.warehouse_id,
            session.session_no,
            session.session_type,
            blindCount ? 1 : 0,
            session.count_date,
            session.notes ?? null,
            session.idempotency_key,
            session.created_by ?? null,
            session.created_at,
            session.updated_at
          ),
        ];

        for (const sku of targetSkus.slice(0, 400)) {
          const sysQty = Math.max(0, Number(stockMap.get(sku.id) ?? 0));
          const unitCost = Math.max(0, Number(sku.cost_price_minor ?? 0));
          const sysVal = Math.round(sysQty * unitCost);
          const lineId = nextId('stkl');
          const ln: StocktakeLineRecord = {
            id: lineId,
            session_id: sessionId,
            business_id: businessId,
            sku_id: sku.id,
            sku_name: sku.name,
            barcode: sku.barcode,
            system_qty: sysQty,
            system_unit_cost_minor: unitCost,
            system_value_minor: sysVal,
            counted_qty: null,
            variance_qty: 0,
            variance_minor: 0,
            scan_count: 0,
            updated_at: nowIso,
          };
          rawLines.push(ln);
          stmts.push(
            env.DB.prepare(
              `INSERT INTO stocktake_lines (
                id, session_id, business_id, sku_id, sku_name, barcode,
                system_qty, system_unit_cost_minor, system_value_minor,
                counted_qty, variance_qty, variance_minor, scan_count, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, ?)`
            ).bind(
              ln.id,
              ln.session_id,
              ln.business_id,
              ln.sku_id,
              ln.sku_name,
              ln.barcode ?? null,
              sysQty,
              unitCost,
              sysVal,
              nowIso
            )
          );
        }

        const payload = {
          ok: true,
          session: {
            ...session,
            blind_count: blindCount,
            lines: redactBlindStocktakeLines(session, rawLines),
          },
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stocktake_sessions',
            session.id,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 10. Submit Barcode / Offline Count Batches into Session
    router.post('/api/v2/warehouse/stocktakes/:id/counts', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const sessionId = params.id;
        const [session, linesRes] = await Promise.all([
          env.DB.prepare('SELECT * FROM stocktake_sessions WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, sessionId)
            .first<StocktakeSessionRecord>(),
          env.DB.prepare('SELECT * FROM stocktake_lines WHERE business_id = ? AND session_id = ? LIMIT 500')
            .bind(businessId, sessionId)
            .all<StocktakeLineRecord>(),
        ]);
        if (!session) {
          throw new GuardError(404, 'STOCKTAKE_NOT_FOUND', `Stocktake ${sessionId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, session.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        if (session.status !== 'DRAFT' && session.status !== 'COUNTING') {
          throw new GuardError(
            409,
            'STOCKTAKE_LOCKED',
            `Cannot record counts when stocktake status is ${session.status}.`
          );
        }

        const rawCounts = Array.isArray(body.counts)
          ? (body.counts as Array<Record<string, unknown>>)
          : [];
        if (rawCounts.length === 0 || rawCounts.length > 200) {
          throw new GuardError(400, 'INVALID_COUNTS', 'Provide 1 to 200 count items.');
        }

        const existingLines = linesRes.results || [];
        const lineBySku = new Map(existingLines.map((l) => [l.sku_id, l]));
        const lineByBarcode = new Map(
          existingLines
            .filter((l) => Boolean(l.barcode))
            .map((l) => [String(l.barcode).trim(), l])
        );

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const stmts: D1Statement[] = [];
        let acceptedCount = 0;

        for (const item of rawCounts) {
          const skuKey = cleanText(item.sku_id, 64);
          const barcodeKey = cleanText(item.barcode, 64);
          const targetLine =
            (skuKey && lineBySku.get(skuKey)) ||
            (barcodeKey && lineByBarcode.get(barcodeKey));
          if (!targetLine) continue;

          const offlineUuid = cleanText(item.offline_count_uuid, 80);
          if (offlineUuid && targetLine.offline_count_uuid === offlineUuid) {
            // Already applied from offline queue sync
            continue;
          }

          const mode = String(item.mode || 'SET').toUpperCase();
          const qtyInput = Number(item.counted_qty ?? 0);
          if (!Number.isFinite(qtyInput) || qtyInput < 0) continue;

          const nextCountedQty =
            mode === 'INCREMENT'
              ? Math.max(0, Number(targetLine.counted_qty ?? 0) + qtyInput)
              : qtyInput;

          const variance = computeStocktakeLineVariance({
            system_qty: Number(targetLine.system_qty ?? 0),
            system_unit_cost_minor: Number(targetLine.system_unit_cost_minor ?? 0),
            counted_qty: nextCountedQty,
          });

          targetLine.counted_qty = variance.counted_qty;
          targetLine.variance_qty = variance.variance_qty;
          targetLine.variance_minor = variance.variance_minor;
          targetLine.scan_count = Number(targetLine.scan_count || 0) + 1;
          if (offlineUuid) targetLine.offline_count_uuid = offlineUuid;

          const reasonCode = cleanText(item.reason_code, 48) ?? targetLine.reason_code ?? null;
          const reasonNote = cleanText(item.reason_note, 200) ?? targetLine.reason_note ?? null;
          const countedAt = cleanText(item.counted_at, 32) || nowIso;

          acceptedCount += 1;
          stmts.push(
            env.DB.prepare(
              `UPDATE stocktake_lines
               SET counted_qty = ?,
                   variance_qty = ?,
                   variance_minor = ?,
                   reason_code = ?,
                   reason_note = ?,
                   counted_by = ?,
                   counted_at = ?,
                   offline_count_uuid = COALESCE(?, offline_count_uuid),
                   scan_count = scan_count + 1,
                   updated_at = ?
               WHERE business_id = ? AND session_id = ? AND id = ?`
            ).bind(
              variance.counted_qty,
              variance.variance_qty,
              variance.variance_minor,
              reasonCode,
              reasonNote,
              actorUid,
              countedAt,
              offlineUuid ?? null,
              nowIso,
              businessId,
              sessionId,
              targetLine.id
            )
          );
        }

        const summary = summarizeStocktakeSessionVariances(existingLines);
        stmts.push(
          env.DB.prepare(
            `UPDATE stocktake_sessions
             SET status = 'COUNTING',
                 total_variance_qty = ?,
                 total_gain_minor = ?,
                 total_loss_minor = ?,
                 net_variance_minor = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            summary.total_variance_qty,
            summary.total_gain_minor,
            summary.total_loss_minor,
            summary.net_variance_minor,
            nowIso,
            businessId,
            sessionId,
            branchId
          )
        );

        const payload = {
          ok: true,
          session_id: sessionId,
          accepted_count: acceptedCount,
          lines: redactBlindStocktakeLines(session, existingLines),
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stocktake_lines',
            sessionId,
            payload,
            nowIso
          )
        );

        await runBatches(env.DB, stmts);
        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 11. Submit Stocktake for Variance Review & Maker-Checker Approval
    router.post('/api/v2/warehouse/stocktakes/:id/submit-review', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const sessionId = params.id;
        const [session, linesRes] = await Promise.all([
          env.DB.prepare('SELECT * FROM stocktake_sessions WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, sessionId)
            .first<StocktakeSessionRecord>(),
          env.DB.prepare('SELECT * FROM stocktake_lines WHERE business_id = ? AND session_id = ? LIMIT 500')
            .bind(businessId, sessionId)
            .all<StocktakeLineRecord>(),
        ]);
        if (!session) {
          throw new GuardError(404, 'STOCKTAKE_NOT_FOUND', `Stocktake ${sessionId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, session.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        if (session.status !== 'COUNTING' && session.status !== 'VARIANCE_REVIEW') {
          throw new GuardError(
            409,
            'INVALID_STOCKTAKE_STATE',
            `Cannot submit stocktake in status ${session.status}.`
          );
        }

        const lines = linesRes.results || [];
        const summary = summarizeStocktakeSessionVariances(lines);
        if (summary.counted_lines === 0) {
          throw new GuardError(400, 'NO_COUNTS_RECORDED', 'At least one SKU must be counted before review.');
        }

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const approvalId = nextId('apr');
        const approvalSummary = `Stocktake ${session.session_no} (${session.warehouse_id}) · Gain ${summary.total_gain_minor} / Loss ${summary.total_loss_minor} minor`;

        const payload = {
          ok: true,
          session_id: session.id,
          status: 'PENDING_APPROVAL',
          approval_id: approvalId,
          variance_summary: summary,
        };

        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO approvals (
              id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
              summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
              required_approvals, approvals_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, 'stocktake_session', ?, 'stocktake_variance_adjustment', ?, ?, ?, ?, ?, ?, 1, '[]', 'PENDING', ?, ?)`
          ).bind(
            approvalId,
            businessId,
            session.branch_id,
            session.id,
            `rule_stkv_${businessId}`,
            approvalSummary,
            summary.abs_variance_minor,
            JSON.stringify({
              session_no: session.session_no,
              warehouse_id: session.warehouse_id,
              variance_summary: summary,
            }),
            actorUid,
            ctx.username,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `UPDATE stocktake_sessions
             SET status = 'PENDING_APPROVAL',
                 approval_id = ?,
                 requested_by = ?,
                 total_variance_qty = ?,
                 total_gain_minor = ?,
                 total_loss_minor = ?,
                 net_variance_minor = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            approvalId,
            actorUid,
            summary.total_variance_qty,
            summary.total_gain_minor,
            summary.total_loss_minor,
            summary.net_variance_minor,
            nowIso,
            businessId,
            session.id,
            branchId
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stocktake_sessions',
            session.id,
            payload,
            nowIso
          ),
        ];

        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: session.branch_id,
          eventType: 'STOCKTAKE_SUBMITTED_FOR_APPROVAL',
          entityType: 'stocktake_session',
          entityId: session.id,
          actorUid,
          actorRole: ctx.role,
          payload: { approval_id: approvalId, summary },
          createdAt: nowIso,
        });

        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 12. Approve or Reject Stocktake Variance (Maker-Checker)
    router.post('/api/v2/warehouse/stocktakes/:id/approve', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const sessionId = params.id;
        const session = await env.DB.prepare(
          'SELECT * FROM stocktake_sessions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, sessionId)
          .first<StocktakeSessionRecord>();
        if (!session) {
          throw new GuardError(404, 'STOCKTAKE_NOT_FOUND', `Stocktake ${sessionId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, session.branch_id);
        requirePermission(ctx, 'purchases.approve', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
        if (session.status !== 'PENDING_APPROVAL') {
          throw new GuardError(
            409,
            'INVALID_STOCKTAKE_STATE',
            `Stocktake ${session.session_no} is ${session.status}; expected PENDING_APPROVAL.`
          );
        }

        const decision =
          String(body.decision || 'APPROVE').toUpperCase() === 'REJECT' ? 'REJECT' : 'APPROVE';
        const note = cleanText(body.note, 200);
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);

        if (session.requested_by && session.requested_by === actorUid && body.allow_owner_override !== true) {
          throw new GuardError(
            403,
            'SELF_APPROVAL_FORBIDDEN',
            'Maker-checker policy: submitter cannot approve their own stocktake variance.'
          );
        }

        const stmts: D1Statement[] = [];
        if (session.approval_id) {
          const aprRow = await env.DB.prepare(
            'SELECT * FROM approvals WHERE business_id = ? AND id = ? AND branch_id = ? AND entity_type = ? AND entity_id = ? LIMIT 1'
          )
            .bind(businessId, session.approval_id, branchId, 'stocktake_session', session.id)
            .first<ApprovalRecord>();
          if (aprRow && aprRow.status === 'PENDING') {
            if (aprRow.requested_by_uid !== actorUid) {
              const dec = validateAndApplyApprovalDecision({
                approval: aprRow,
                approver_uid: actorUid,
                approver_name: ctx.username,
                approver_role: ctx.role,
                decision,
                note,
                decided_at: nowIso,
              });
              stmts.push(
                env.DB.prepare(
                  `UPDATE approvals
                   SET status = ?, approvals_json = ?, decided_by_uid = ?, decided_at = ?, decision_note = ?, updated_at = ?
                   WHERE business_id = ? AND id = ? AND branch_id = ? AND entity_type = 'stocktake_session' AND entity_id = ?`
                ).bind(
                  dec.nextStatus,
                  dec.approvalsJson,
                  actorUid,
                  nowIso,
                  note,
                  nowIso,
                  businessId,
                  aprRow.id,
                  branchId,
                  session.id
                )
              );
            }
          }
        }

        const nextSessionStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        stmts.push(
          env.DB.prepare(
            `UPDATE stocktake_sessions
             SET status = ?,
                 approved_by = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_by END,
                 approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END,
                 rejected_reason = CASE WHEN ? = 'REJECTED' THEN ? ELSE rejected_reason END,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            nextSessionStatus,
            nextSessionStatus,
            actorUid,
            nextSessionStatus,
            nowIso,
            nextSessionStatus,
            note || 'Rejected during variance review',
            nowIso,
            businessId,
            session.id,
            branchId
          )
        );

        const payload = {
          ok: true,
          session_id: session.id,
          status: nextSessionStatus,
          approved_by: decision === 'APPROVE' ? actorUid : null,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stocktake_sessions',
            session.id,
            payload,
            nowIso
          )
        );

        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: session.branch_id,
          eventType: decision === 'APPROVE' ? 'STOCKTAKE_APPROVED' : 'STOCKTAKE_REJECTED',
          entityType: 'stocktake_session',
          entityId: session.id,
          actorUid,
          actorRole: ctx.role,
          payload: { decision, note },
          createdAt: nowIso,
        });

        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 13. Post Approved Stocktake Variance Adjustments to Stock & GL
    router.post('/api/v2/warehouse/stocktakes/:id/post', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const sessionId = params.id;
        const [session, linesRes, coa] = await Promise.all([
          env.DB.prepare('SELECT * FROM stocktake_sessions WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, sessionId)
            .first<StocktakeSessionRecord>(),
          env.DB.prepare('SELECT * FROM stocktake_lines WHERE business_id = ? AND session_id = ? LIMIT 500')
            .bind(businessId, sessionId)
            .all<StocktakeLineRecord>(),
          ensureBusinessCoa(env.DB, businessId),
        ]);
        if (!session) {
          throw new GuardError(404, 'STOCKTAKE_NOT_FOUND', `Stocktake ${sessionId} not found.`);
        }
        const branchId = resolveTenantBranchId(ctx, session.branch_id);
        requirePermission(ctx, 'inventory.adjust', branchId);
        const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

        const lines = linesRes.results || [];
        const countedLines = lines.filter(
          (line) => line.counted_qty !== null && line.counted_qty !== undefined
        );
        const blobSkus = await loadBlobSkus(
          env.DB,
          businessId,
          branchId,
          session.warehouse_id,
          countedLines.map((line) => line.sku_id)
        );
        const loadedBySku = blobSkus
          ? await loadBlobValuationStates(env.DB, {
              businessId,
              branchId,
              warehouseId: session.warehouse_id,
              asOfDate: session.count_date,
              lines: countedLines,
              blobSkus,
            })
          : await loadWarehouseSkuStates(env.DB, {
              businessId,
              branchId,
              warehouseId: session.warehouse_id,
              skuIds: countedLines.map((line) => line.sku_id),
              asOfDate: session.count_date,
            });
        const loadedPairs = countedLines.map((line) => {
          const loaded = loadedBySku.get(line.sku_id);
          if (!loaded) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
          }
          return { line, loaded };
        });

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const plan = buildStocktakePostingPlan({
          session,
          items: loadedPairs.map((p) => ({
            line: p.line,
            current_state: p.loaded.state,
          })),
          actor_uid: actorUid,
          legal_entity_id: resolveLegalEntityId(ctx, session.branch_id),
          now_iso: nowIso,
        });

        const stmts: D1Statement[] = [];
        const journalIds = plan.journals.map((journal) => journal.journal_input.id!);
        const journalStatements = await prepareValidatedJournalStatementsBatch(
          env.DB,
          coa,
          plan.journals.map((journal, jIdx) => ({
            input: journal.journal_input,
            idempotencyKey: `${scopedIdempotencyKey}:j_stk:${jIdx}`,
          }))
        );
        for (const statements of journalStatements) stmts.push(...statements);


        for (const adj of plan.adjusted_lines) {
          const prev = loadedBySku.get(adj.sku_id)!;
          if (blobSkus) {
            // Only a half-upgraded business has a row here to keep in step.
            stmts.push(
              env.DB.prepare(
                `UPDATE vendor_stock_levels SET qty = MAX(0, qty + ?), rev = rev + 1, updated_at = ?
                 WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
              ).bind(adj.qty_delta, nowIso, businessId, adj.sku_id, session.branch_id, session.warehouse_id)
            );
          } else {
            stmts.push(...buildStatePersistStatements(env.DB, prev.prevLayers, adj.next_state, nowIso));
          }
          stmts.push(
            env.DB.prepare(
              `INSERT INTO inventory_movements (
                id, business_id, branch_id, warehouse_id, sku_id, category, movement_type,
                movement_date, valuation_method, qty_delta, unit_cost_minor, total_cost_minor,
                reason_code, reason_note, reference_id, journal_id, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('imv'),
              businessId,
              session.branch_id,
              session.warehouse_id,
              adj.sku_id,
              prev.state.category,
              session.count_date,
              prev.state.method,
              adj.qty_delta,
              adj.next_state.avg_unit_cost_minor,
              adj.adjustment_value_minor,
              adj.qty_delta > 0 ? 'CYCLE_COUNT_GAIN' : 'CYCLE_COUNT_LOSS',
              `Stocktake ${session.session_no}`,
              session.id,
              journalIds[0] || null,
              `${scopedIdempotencyKey}:mv:${adj.sku_id}`,
              actorUid,
              nowIso
            )
          );
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE stocktake_sessions
             SET status = 'POSTED',
                 posted_by = ?,
                 posted_at = ?,
                 total_gain_minor = ?,
                 total_loss_minor = ?,
                 net_variance_minor = ?,
                 adjustment_journal_ids_json = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            actorUid,
            nowIso,
            plan.total_gain_minor,
            plan.total_loss_minor,
            plan.total_gain_minor - plan.total_loss_minor,
            JSON.stringify(journalIds),
            nowIso,
            businessId,
            session.id,
            branchId
          )
        );

        const payload = {
          ok: true,
          session_id: session.id,
          status: 'POSTED',
          adjusted_skus: plan.adjusted_lines.length,
          total_gain_minor: plan.total_gain_minor,
          total_loss_minor: plan.total_loss_minor,
          journal_ids: journalIds,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'stocktake_sessions',
            session.id,
            payload,
            nowIso
          )
        );

        if (blobSkus) {
          // Stock first: a retry skips it, so a failed ledger write never counts twice.
          await applyStocktakeToBlob(env.DB, businessId, session.id, plan.adjusted_lines, nowIso);
        }
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: session.branch_id,
          eventType: 'STOCKTAKE_ADJUSTMENT_POSTED',
          entityType: 'stocktake_session',
          entityId: session.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            adjusted_skus: plan.adjusted_lines.length,
            total_gain_minor: plan.total_gain_minor,
            total_loss_minor: plan.total_loss_minor,
            journal_ids: journalIds,
          },
          createdAt: nowIso,
        });

        if (plan.adjusted_lines.length > 0) {
          await enqueueAnalyticsAggregateJob(env.DB, {
            event_type: 'INVENTORY_MOVEMENT_POSTED',
            event_id: `stk_${session.id}`,
            business_id: businessId,
            branch_id: session.branch_id,
            business_date: session.count_date,
            lines: plan.adjusted_lines.map((adj) => {
              const prev = loadedBySku.get(adj.sku_id);
              return {
                sku_id: adj.sku_id,
                category: prev?.state.category || 'General',
                qty: 0,
                adjusted_qty: adj.qty_delta,
              };
            }),
            tx_count_delta: 0,
          });
        }

        return jsonResponse(payload);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });
  },
};
