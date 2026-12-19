import {
  createEmptySkuValuationState,
  resolveEffectiveStandardCost,
  resolveEffectiveValuationPolicy,
  type InventoryCostLayer,
  type InventoryValuationPolicyRecord,
  type SkuValuationState,
  type StandardCostRuleRecord,
} from '../../../src/shared/inventory/valuation.ts';
import type { Env } from '../../index.ts';
import { GuardError } from './guards.ts';

export interface BulkLoadedSkuValuation {
  state: SkuValuationState;
  prevLayers: InventoryCostLayer[];
  skuCostMinor: number;
  policyResolution: ReturnType<typeof resolveEffectiveValuationPolicy>;
  standardCostRule: StandardCostRuleRecord | null;
}

export interface LoadSkuValuationStatesOptions {
  businessId: string;
  branchId: string;
  warehouseId: string;
  skuIds: string[];
  asOfDate: string;
  policyLimit?: number;
  standardCostLimit?: number;
  layerLimit?: number;
  excludeDeletedStock?: boolean;
  requireSku?: boolean;
  policyOrderByUpdatedAt?: boolean;
  fallbackAvgWhenNoActiveQty?: boolean;
  categoryOverrides?: Map<string, string | null>;
}

function cleanCategory(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().slice(0, 64);
  return normalized || null;
}

export async function loadSkuValuationStates(
  db: Env['DB'],
  opts: LoadSkuValuationStatesOptions
): Promise<Map<string, BulkLoadedSkuValuation>> {
  const skuIds = [...new Set(opts.skuIds.map((id) => id.trim()).filter(Boolean))];
  const loadedBySku = new Map<string, BulkLoadedSkuValuation>();
  if (skuIds.length === 0) return loadedBySku;

  const policyLimit = Math.max(1, Math.min(200, Math.trunc(opts.policyLimit ?? 50)));
  const standardCostLimit = Math.max(1, Math.min(500, Math.trunc(opts.standardCostLimit ?? 20)));
  const layerLimit = Math.max(1, Math.min(2000, Math.trunc(opts.layerLimit ?? 250)));
  const excludeDeletedStock = opts.excludeDeletedStock !== false;
  const policyOrderByUpdatedAt = opts.policyOrderByUpdatedAt === true;
  const fallbackAvgWhenNoActiveQty = opts.fallbackAvgWhenNoActiveQty !== false;
  const chunks: string[][] = [];
  for (let i = 0; i < skuIds.length; i += 80) chunks.push(skuIds.slice(i, i + 80));

  const policyOrder = policyOrderByUpdatedAt
    ? 'ORDER BY effective_from DESC, updated_at DESC'
    : 'ORDER BY effective_from DESC';
  const stockDeletedFilter = excludeDeletedStock ? ' AND deleted_at IS NULL' : '';

  const [policyRes, skuResults, stockResults, standardResults, layerResults, maxSeqResults] =
    await Promise.all([
      db.prepare(
        `SELECT id, business_id, category, method, effective_from, effective_to,
                verification_status, reason, created_by, created_at, updated_at
         FROM inventory_valuation_policies
         WHERE business_id = ?
         ${policyOrder}
         LIMIT ?`
      ).bind(opts.businessId, policyLimit).all<InventoryValuationPolicyRecord>(),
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
          `SELECT sku_id, qty
           FROM vendor_stock_levels
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             ${stockDeletedFilter}
             AND sku_id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(opts.businessId, opts.branchId, opts.warehouseId, ...chunk)
          .all<{ sku_id: string; qty: number }>()
          .catch(() => ({ results: [] as Array<{ sku_id: string; qty: number }> }))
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
           WHERE sku_row_no <= ?
           ORDER BY sku_id, effective_from DESC`
        ).bind(opts.businessId, ...chunk, standardCostLimit)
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
           WHERE sku_row_no <= ?
           ORDER BY sku_id, receipt_date ASC, seq ASC`
        ).bind(opts.businessId, opts.branchId, opts.warehouseId, ...chunk, layerLimit)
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

  const skuById = new Map(
    skuResults.flatMap((result) => result.results || []).map((row) => [row.id, row])
  );
  const stockBySku = new Map(
    stockResults.flatMap((result) => result.results || []).map((row) => [row.sku_id, row])
  );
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
    if (!skuRow && opts.requireSku) {
      throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU was not found in this business.');
    }
    const category =
      cleanCategory(opts.categoryOverrides?.get(skuId)) ||
      cleanCategory(skuRow?.category) ||
      'General';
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
    const skuCostMinor = Math.max(0, Math.trunc(Number(skuRow?.cost_price_minor || 0)));
    const state = createEmptySkuValuationState({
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

    state.next_seq = Number(maxSeqBySku.get(skuId) || 0) + 1;
    if (activeLayers.length > 0) {
      state.layers = activeLayers.map((layer) => ({ ...layer }));
      state.qty_on_hand = activeLayers.reduce((sum, layer) => sum + Number(layer.remaining_qty || 0), 0);
      state.total_value_minor = activeLayers.reduce((sum, layer) => sum + Number(layer.remaining_value_minor || 0), 0);
      state.avg_unit_cost_minor =
        state.method === 'STANDARD_COST' && state.standard_cost_minor !== null
          ? state.standard_cost_minor
          : state.qty_on_hand > 0
            ? Math.round(state.total_value_minor / state.qty_on_hand)
            : fallbackAvgWhenNoActiveQty
              ? skuCostMinor
              : 0;
    } else {
      const stockRow = stockBySku.get(skuId);
      if (stockRow && Number(stockRow.qty || 0) > 0) {
        const legacyQty = Number(stockRow.qty);
        const legacyUnitCost =
          state.method === 'STANDARD_COST' && state.standard_cost_minor !== null
            ? state.standard_cost_minor
            : skuCostMinor;
        state.qty_on_hand = legacyQty;
        state.avg_unit_cost_minor = legacyUnitCost;
        state.total_value_minor = Math.round(legacyQty * legacyUnitCost);
      }
    }

    loadedBySku.set(skuId, {
      state,
      prevLayers: activeLayers,
      skuCostMinor,
      policyResolution,
      standardCostRule,
    });
  }
  return loadedBySku;
}
