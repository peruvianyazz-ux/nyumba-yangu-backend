import {
  buildDeliveryCogsJournalInput,
  buildDispatchGitJournalInput,
  FulfillmentDomainError,
  resolveNextDeliveryStatus,
  validatePickQuantities,
  type DeliveryNoteLineRecord,
  type DeliveryNoteRecord,
  type DeliveryNoteStatus,
  type DispatchEventType,
  type DispatchTrackingEventRecord,
  type PackListLineRecord,
  type PackListRecord,
  type PickListLineRecord,
  type PickListRecord,
  type PickSourceType,
} from '../../../src/shared/fulfillment/engine.ts';
import {
  readRuleAccountCode,
  readRuleBoolean,
} from '../../../src/shared/engineSwitches.ts';
import {
  assertEngineEnabled,
  buildIdempotencyStatement,
  buildReservedQtyIncrementStatements,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  getEffectiveRule,
  issueSkuStockForOperations,
  loadOperationsRules,
  nextId,
  readJsonBody,
  receiveSkuStockForOperationsBatch,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
} from '../_shared/guards.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

function pickCodeNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

async function loadPickListStockRows(
  db: Parameters<typeof loadOperationsRules>[0],
  businessId: string,
  branchId: string,
  warehouseId: string,
  skuIds: string[]
): Promise<Map<string, { qty: number; reserved_qty: number }>> {
  const uniqueIds = [...new Set(skuIds.filter(Boolean))];
  const rowsBySku = new Map<string, { qty: number; reserved_qty: number }>();
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    try {
      const result = await db.prepare(
        `SELECT sku_id, qty, reserved_qty
         FROM vendor_stock_levels
         WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
           AND deleted_at IS NULL
           AND sku_id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(businessId, branchId, warehouseId, ...chunk)
        .all<{ sku_id: string; qty: number; reserved_qty: number }>();
      for (const row of result.results || []) rowsBySku.set(row.sku_id, row);
    } catch {
      // Preserve the old per-SKU fail-open lookup if a bulk read is unavailable.
      for (const skuId of chunk) {
        const row = await db.prepare(
          `SELECT qty, reserved_qty FROM vendor_stock_levels
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?
             AND deleted_at IS NULL
           LIMIT 1`
        ).bind(businessId, skuId, branchId, warehouseId)
          .first<{ qty: number; reserved_qty: number }>()
          .catch(() => null);
        if (row) rowsBySku.set(skuId, row);
      }
    }
  }
  return rowsBySku;
}


async function loadRowsForParentIds<T>(
  db: Parameters<typeof loadOperationsRules>[0],
  businessId: string,
  table: 'pick_list_lines' | 'pack_list_lines' | 'delivery_note_lines' | 'dispatch_tracking_events',
  parentColumn: 'pick_list_id' | 'pack_list_id' | 'delivery_note_id',
  parentIds: string[],
  orderBy: string,
  perChunkLimit?: number
): Promise<T[]> {
  const uniqueIds = [...new Set(parentIds.filter(Boolean))];
  const rows: T[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const limitSql = perChunkLimit ? ' LIMIT ?' : '';
    const result = await db.prepare(
      `SELECT * FROM ${table}
       WHERE business_id = ? AND ${parentColumn} IN (${chunk.map(() => '?').join(', ')})
       ORDER BY ${orderBy}${limitSql}`
    ).bind(businessId, ...chunk, ...(perChunkLimit ? [perChunkLimit] : []))
      .all<T>();
    rows.push(...(result.results || []));
  }
  return rows;
}

export const fulfillmentModule: WorkerModule = {
  name: 'fulfillment',
  register(router) {
    // 1. Rules (GET / POST)
    router.get('/api/v2/fulfillment/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const rules = await loadOperationsRules(env.DB, businessId, 'FULFILLMENT');
      const asOf = todayIsoDate();
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        rules,
        effective: {
          pick_auto_reserve: readRuleBoolean(
            getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'PICK_AUTO_RESERVE', asOf),
            true
          ),
          dispatch_post_git: readRuleBoolean(
            getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'DISPATCH_POST_GIT', asOf),
            true
          ),
          git_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'GIT_ACCOUNT_CODE', asOf),
            '1320'
          ),
          inventory_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'INVENTORY_ACCOUNT_CODE', asOf),
            '1300'
          ),
          cogs_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'COGS_ACCOUNT_CODE', asOf),
            '5010'
          ),
        },
      });
    });

    router.post('/api/v2/fulfillment/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 64);
      if (!ruleCode) throw new GuardError(400, 'INVALID_RULE', 'rule_code is required.');
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('oer');
      const result = { ok: true, id, rule_code: ruleCode, verification_status: verStatus };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO operations_engine_rules (
              id, business_id, branch_id, domain, rule_code, rule_value_text,
              rule_value_bps, rule_value_minor, effective_from, effective_to,
              verification_status, description, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, 'FULFILLMENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, domain, rule_code, effective_from) DO UPDATE SET
              rule_value_text = excluded.rule_value_text,
              rule_value_bps = excluded.rule_value_bps,
              rule_value_minor = excluded.rule_value_minor,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              description = excluded.description,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            ruleCode,
            cleanText(body.rule_value_text, 120),
            body.rule_value_bps !== undefined && body.rule_value_bps !== null
              ? Math.trunc(Number(body.rule_value_bps))
              : null,
            body.rule_value_minor !== undefined && body.rule_value_minor !== null
              ? Math.trunc(Number(body.rule_value_minor))
              : null,
            effectiveFrom,
            effectiveTo,
            verStatus,
            cleanText(body.description, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'operations_engine_rules',
          id,
          result,
          nowIso
        ),
      ]);
      return jsonResponse(result, 201);
    });

    // 2. Pick Lists (GET / POST / Confirm Pick)
    router.get('/api/v2/fulfillment/pick-lists', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const status = cleanText(url.searchParams.get('status'), 32);

      const res = status
        ? await env.DB
            .prepare(
              `SELECT * FROM pick_lists
               WHERE business_id = ? AND status = ?
               ORDER BY pick_date DESC, created_at DESC LIMIT 80`
            )
            .bind(businessId, status)
            .all<PickListRecord>()
        : await env.DB
            .prepare(
              `SELECT * FROM pick_lists
               WHERE business_id = ?
               ORDER BY pick_date DESC, created_at DESC LIMIT 80`
            )
            .bind(businessId)
            .all<PickListRecord>();

      const pickLists = res.results || [];
      if (pickLists.length > 0) {
        const lines = await loadRowsForParentIds<PickListLineRecord>(
          env.DB, businessId, 'pick_list_lines', 'pick_list_id',
          pickLists.map((pick) => pick.id), 'pick_list_id ASC, line_no ASC'
        );
        const byParent = new Map<string, PickListLineRecord[]>();
        for (const ln of lines) {
          const arr = byParent.get(ln.pick_list_id) || [];
          arr.push(ln);
          byParent.set(ln.pick_list_id, arr);
        }
        for (const p of pickLists) {
          p.lines = byParent.get(p.id) || [];
        }
      }
      return jsonResponse({ ok: true, business_id: businessId, pick_lists: pickLists });
    });

    router.post('/api/v2/fulfillment/pick-lists', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const pickDate = cleanText(body.pick_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, branchId, 'FULFILLMENT', pickDate);

      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const sourceType = (cleanText(body.source_type, 32) || 'MANUAL') as PickSourceType;
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        throw new GuardError(400, 'EMPTY_PICK_LIST', 'At least one pick line is required.');
      }
      if (rawLines.length > 40) {
        throw new GuardError(400, 'TOO_MANY_LINES', 'Maximum 40 lines per pick list.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'FULFILLMENT');
      const autoReserve = readRuleBoolean(
        getEffectiveRule(rules, businessId, branchId, 'FULFILLMENT', 'PICK_AUTO_RESERVE', pickDate),
        true
      );

      const pickId = nextId('pick');
      const pickNo = cleanText(body.pick_no, 40) || pickCodeNo('PKL');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      const reservationIds: string[] = [];
      const reservationRows: Array<{
        id: string;
        skuId: string;
        referenceType: 'SALES_ORDER' | 'TRANSFER_ORDER' | 'OTHER';
        qty: number;
        idempotencyKey: string;
      }> = [];
      const reservedQtyBySku = new Map<string, number>();
      let totalRequested = 0;

      const parsedLines: Array<{
        id: string;
        line_no: number;
        sku_id: string;
        sku_code: string;
        sku_name: string;
        bin_location: string | null;
        unit: string;
        requested_qty: number;
        lot_or_serial: string | null;
        reservation_id: string | null;
        notes: string | null;
      }> = [];

      const normalizedLines = rawLines.map((raw, index) => {
        const line = raw as Record<string, unknown>;
        const skuId = cleanText(line.sku_id, 64);
        const skuCode = cleanText(line.sku_code, 64) || skuId || `SKU-${index + 1}`;
        const skuName = cleanText(line.sku_name, 140) || skuCode;
        const reqQty = Number(line.requested_qty || 0);
        if (!skuId || !Number.isFinite(reqQty) || reqQty <= 0) {
          throw new GuardError(400, 'INVALID_PICK_LINE', 'Each pick line requires sku_id and requested_qty > 0.');
        }
        return { line, skuId, skuCode, skuName, reqQty };
      });
      const shouldReserve = autoReserve && body.reserve_stock !== false;
      const stockBySku = shouldReserve
        ? await loadPickListStockRows(
            env.DB,
            businessId,
            branchId,
            warehouseId,
            normalizedLines.map((line) => line.skuId)
          )
        : new Map<string, { qty: number; reserved_qty: number }>();

      for (let i = 0; i < normalizedLines.length; i += 1) {
        const { line, skuId, skuCode, skuName, reqQty } = normalizedLines[i];
        let reservationId: string | null = null;
        if (shouldReserve) {
          const stockRow = stockBySku.get(skuId);
          const avail = Number(stockRow?.qty || 0) - Number(stockRow?.reserved_qty || 0);
          if (stockRow && avail + 1e-6 >= reqQty) {
            reservationId = nextId('res');
            reservationIds.push(reservationId);
            stockBySku.set(skuId, {
              ...stockRow,
              reserved_qty: Number(stockRow.reserved_qty || 0) + reqQty,
            });
            const resRefType =
              sourceType === 'SALES_ORDER' || sourceType === 'TRANSFER_ORDER'
                ? sourceType
                : 'OTHER';
            reservationRows.push({
              id: reservationId,
              skuId,
              referenceType: resRefType,
              qty: reqQty,
              idempotencyKey: `${idempotencyKey}:res:${i}`,
            });
            reservedQtyBySku.set(
              skuId,
              (reservedQtyBySku.get(skuId) || 0) + reqQty
            );
          }
        }

        const lineId = nextId('pkl');
        totalRequested += reqQty;
        parsedLines.push({
          id: lineId,
          line_no: i + 1,
          sku_id: skuId,
          sku_code: skuCode,
          sku_name: skuName,
          bin_location: cleanText(line.bin_location, 48),
          unit: cleanText(line.unit, 24) || 'unit',
          requested_qty: reqQty,
          lot_or_serial: cleanText(line.lot_or_serial, 64),
          reservation_id: reservationId,
          notes: cleanText(line.notes, 140),
        });
      }

      stmts.unshift(
        env.DB
          .prepare(
            `INSERT INTO pick_lists (
              id, business_id, branch_id, warehouse_id, pick_no, source_type, source_id,
              customer_id, customer_name, assigned_to, status, pick_date, notes,
              total_requested_qty, total_picked_qty, reservation_ids_json,
              created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            pickId,
            businessId,
            branchId,
            warehouseId,
            pickNo,
            sourceType,
            cleanText(body.source_id, 64),
            cleanText(body.customer_id, 64),
            cleanText(body.customer_name, 120),
            cleanText(body.assigned_to, 80),
            pickDate,
            cleanText(body.notes, 240),
            totalRequested,
            JSON.stringify(reservationIds),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          )
      );

      const reservationStmts: D1Statement[] = [];
      for (let offset = 0; offset < reservationRows.length; offset += 6) {
        const chunk = reservationRows.slice(offset, offset + 6);
        const valuesSql = chunk
          .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', NULL, ?, ?, ?, ?, ?)")
          .join(', ');
        reservationStmts.push(
          env.DB
            .prepare(
              `INSERT INTO stock_reservations (
                id, business_id, branch_id, warehouse_id, sku_id,
                reference_type, reference_id, qty_reserved, qty_fulfilled, status,
                expires_at, note, created_by, idempotency_key, created_at, updated_at
              ) VALUES ${valuesSql}`
            )
            .bind(
              ...chunk.flatMap((row) => [
                row.id,
                businessId,
                branchId,
                warehouseId,
                row.skuId,
                row.referenceType,
                pickId,
                row.qty,
                `Pick list ${pickNo}`,
                actor,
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
          branchId,
          warehouseId,
          quantitiesBySku: reservedQtyBySku,
          nowIso,
        })
      );
      if (reservationStmts.length > 0) {
        stmts.splice(1, 0, ...reservationStmts);
      }

      for (const pl of parsedLines) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO pick_list_lines (
                id, pick_list_id, business_id, line_no, sku_id, sku_code, sku_name,
                bin_location, unit, requested_qty, picked_qty, lot_or_serial,
                reservation_id, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
            )
            .bind(
              pl.id,
              pickId,
              businessId,
              pl.line_no,
              pl.sku_id,
              pl.sku_code,
              pl.sku_name,
              pl.bin_location,
              pl.unit,
              pl.requested_qty,
              pl.lot_or_serial,
              pl.reservation_id,
              pl.notes,
              nowIso
            )
        );
      }

      const result = {
        ok: true,
        pick_list: {
          id: pickId,
          pick_no: pickNo,
          status: 'DRAFT',
          total_requested_qty: totalRequested,
          reservations_created: reservationIds.length,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'pick_lists', pickId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'fulfillment.pick_list.created',
        entityType: 'pick_list',
        entityId: pickId,
        payload: result.pick_list,
        createdAt: nowIso,
      });
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/fulfillment/pick-lists/:id/confirm', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const pick = await env.DB
        .prepare('SELECT * FROM pick_lists WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<PickListRecord>();
      if (!pick) throw new GuardError(404, 'PICK_NOT_FOUND', 'Pick list not found.');
      if (pick.status === 'CANCELLED' || pick.status === 'PICKED') {
        throw new GuardError(409, 'INVALID_PICK_STATUS', `Pick list is already ${pick.status}.`);
      }

      await assertEngineEnabled(env.DB, businessId, pick.branch_id, 'FULFILLMENT', todayIsoDate());

      const linesRes = await env.DB
        .prepare('SELECT * FROM pick_list_lines WHERE business_id = ? AND pick_list_id = ? ORDER BY line_no ASC LIMIT 60')
        .bind(businessId, pick.id)
        .all<PickListLineRecord>();
      const pickLines = linesRes.results || [];
      const rawUpdates = Array.isArray(body.lines)
        ? body.lines.map((l) => {
            const o = l as Record<string, unknown>;
            return { line_id: String(o.line_id || ''), picked_qty: Number(o.picked_qty || 0) };
          })
        : [];

      let validation;
      try {
        validation = validatePickQuantities(pickLines, rawUpdates);
      } catch (err) {
        if (err instanceof FulfillmentDomainError) rethrowDomainError(err);
        throw err;
      }

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const nextStatus = validation.all_picked ? 'PICKED' : 'IN_PROGRESS';
      const stmts: D1Statement[] = [];

      for (const upd of validation.resolvedUpdates) {
        stmts.push(
          env.DB
            .prepare('UPDATE pick_list_lines SET picked_qty = ? WHERE business_id = ? AND id = ?')
            .bind(upd.picked_qty, businessId, upd.line_id)
        );
      }
      stmts.push(
        env.DB
          .prepare(
            `UPDATE pick_lists
             SET status = ?, total_picked_qty = ?, picked_at = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            nextStatus,
            validation.total_picked_qty,
            nextStatus === 'PICKED' ? nowIso : null,
            nowIso,
            businessId,
            pick.id
          )
      );

      const result = {
        ok: true,
        pick_list_id: pick.id,
        status: nextStatus,
        total_requested_qty: validation.total_requested_qty,
        total_picked_qty: validation.total_picked_qty,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'pick_lists', pick.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: pick.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'fulfillment.pick_list.confirmed',
        entityType: 'pick_list',
        entityId: pick.id,
        payload: result,
        createdAt: nowIso,
      });
      return jsonResponse(result);
    });

    // 3. Pack Lists (GET / POST / Pack)
    router.get('/api/v2/fulfillment/pack-lists', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB
        .prepare('SELECT * FROM pack_lists WHERE business_id = ? ORDER BY created_at DESC LIMIT 80')
        .bind(businessId)
        .all<PackListRecord>();
      const packLists = res.results || [];
      if (packLists.length > 0) {
        const lines = await loadRowsForParentIds<PackListLineRecord>(
          env.DB, businessId, 'pack_list_lines', 'pack_list_id',
          packLists.map((pack) => pack.id), 'pack_list_id ASC, package_no ASC'
        );
        const map = new Map<string, PackListLineRecord[]>();
        for (const ln of lines) {
          const arr = map.get(ln.pack_list_id) || [];
          arr.push(ln);
          map.set(ln.pack_list_id, arr);
        }
        for (const pk of packLists) {
          pk.lines = map.get(pk.id) || [];
        }
      }
      return jsonResponse({ ok: true, business_id: businessId, pack_lists: packLists });
    });

    router.post('/api/v2/fulfillment/pack-lists', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const pickListId = cleanText(body.pick_list_id, 64);
      if (!pickListId) {
        throw new GuardError(400, 'MISSING_PICK_LIST', 'pick_list_id is required to create a pack list.');
      }

      const pick = await env.DB
        .prepare('SELECT * FROM pick_lists WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, pickListId)
        .first<PickListRecord>();
      if (!pick) throw new GuardError(404, 'PICK_NOT_FOUND', 'Pick list not found.');
      if (pick.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_PICK_STATUS', 'Cannot pack a cancelled pick list.');
      }

      await assertEngineEnabled(env.DB, businessId, pick.branch_id, 'FULFILLMENT', todayIsoDate());

      const pickLinesRes = await env.DB
        .prepare('SELECT * FROM pick_list_lines WHERE business_id = ? AND pick_list_id = ? ORDER BY line_no ASC LIMIT 60')
        .bind(businessId, pick.id)
        .all<PickListLineRecord>();
      const pickLines = pickLinesRes.results || [];
      if (pickLines.length === 0) {
        throw new GuardError(400, 'EMPTY_PICK_LIST', 'Pick list has no items to pack.');
      }

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      const packId = nextId('pack');
      const packNo = cleanText(body.pack_no, 40) || pickCodeNo('PCK');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];

      const packLinesToInsert: PackListLineRecord[] = [];
      let maxPkg = Math.max(1, Math.trunc(Number(body.package_count || 1)));
      let totalWeightGrams = 0;

      if (rawLines.length > 0) {
        for (const r of rawLines) {
          const obj = r as Record<string, unknown>;
          const skuId = cleanText(obj.sku_id, 64);
          const packedQty = Number(obj.packed_qty || 0);
          if (!skuId || !Number.isFinite(packedQty) || packedQty <= 0) {
            throw new GuardError(400, 'INVALID_PACK_LINE', 'Each pack line needs sku_id and packed_qty > 0.');
          }
          const pickLineId = cleanText(obj.pick_line_id, 64);
          if (pickLineId && !pickLines.some((pl) => pl.id === pickLineId)) {
            throw new GuardError(404, 'PICK_LINE_NOT_FOUND', 'Pick line does not belong to this pick list.');
          }
          const pkgNo = Math.max(1, Math.trunc(Number(obj.package_no || 1)));
          if (pkgNo > maxPkg) maxPkg = pkgNo;
          const wt = Math.max(0, Math.trunc(Number(obj.weight_grams || 0)));
          totalWeightGrams += wt;
          packLinesToInsert.push({
            id: nextId('pckl'),
            pack_list_id: packId,
            business_id: businessId,
            pick_line_id: pickLineId,
            sku_id: skuId,
            sku_code: cleanText(obj.sku_code, 64) || skuId,
            sku_name: cleanText(obj.sku_name, 140) || skuId,
            package_no: pkgNo,
            packed_qty: packedQty,
            lot_or_serial: cleanText(obj.lot_or_serial, 64),
            weight_grams: wt,
            created_at: nowIso,
          });
        }
      } else {
        for (const pl of pickLines) {
          const qtyToPack = Number(pl.picked_qty || 0) > 0 ? Number(pl.picked_qty) : Number(pl.requested_qty);
          packLinesToInsert.push({
            id: nextId('pckl'),
            pack_list_id: packId,
            business_id: businessId,
            pick_line_id: pl.id,
            sku_id: pl.sku_id,
            sku_code: pl.sku_code,
            sku_name: pl.sku_name,
            package_no: 1,
            packed_qty: qtyToPack,
            lot_or_serial: pl.lot_or_serial ?? null,
            weight_grams: 0,
            created_at: nowIso,
          });
        }
      }

      const markPacked = body.mark_packed !== false;
      const status = markPacked ? 'PACKED' : 'DRAFT';

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO pack_lists (
              id, business_id, branch_id, warehouse_id, pack_no, pick_list_id,
              source_type, source_id, customer_name, package_count, total_weight_grams,
              status, packed_by, packed_at, notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            packId,
            businessId,
            pick.branch_id,
            pick.warehouse_id,
            packNo,
            pick.id,
            pick.source_type,
            pick.source_id ?? null,
            cleanText(body.customer_name, 120) || pick.customer_name || null,
            maxPkg,
            totalWeightGrams,
            status,
            markPacked ? actor : null,
            markPacked ? nowIso : null,
            cleanText(body.notes, 240),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          )
      );

      for (const pl of packLinesToInsert) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO pack_list_lines (
                id, pack_list_id, business_id, pick_line_id, sku_id, sku_code, sku_name,
                package_no, packed_qty, lot_or_serial, weight_grams, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              pl.id,
              packId,
              businessId,
              pl.pick_line_id ?? null,
              pl.sku_id,
              pl.sku_code,
              pl.sku_name,
              pl.package_no,
              pl.packed_qty,
              pl.lot_or_serial ?? null,
              pl.weight_grams,
              nowIso
            )
        );
      }

      const result = {
        ok: true,
        pack_list: {
          id: packId,
          pack_no: packNo,
          pick_list_id: pick.id,
          package_count: maxPkg,
          status,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'pack_lists', packId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 4. Delivery Notes & Dispatch (GET / POST / Dispatch / Track Event / POD)
    router.get('/api/v2/fulfillment/delivery-notes', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const status = cleanText(url.searchParams.get('status'), 32);

      const res = status
        ? await env.DB
            .prepare(
              `SELECT * FROM delivery_notes
               WHERE business_id = ? AND status = ?
               ORDER BY dispatch_date DESC, created_at DESC LIMIT 80`
            )
            .bind(businessId, status)
            .all<DeliveryNoteRecord>()
        : await env.DB
            .prepare(
              `SELECT * FROM delivery_notes
               WHERE business_id = ?
               ORDER BY dispatch_date DESC, created_at DESC LIMIT 80`
            )
            .bind(businessId)
            .all<DeliveryNoteRecord>();

      const notes = res.results || [];
      if (notes.length > 0) {
        const [deliveryLines, trackingEvents] = await Promise.all([
          loadRowsForParentIds<DeliveryNoteLineRecord>(
            env.DB, businessId, 'delivery_note_lines', 'delivery_note_id',
            notes.map((note) => note.id), 'delivery_note_id ASC, id ASC'
          ),
          loadRowsForParentIds<DispatchTrackingEventRecord>(
            env.DB, businessId, 'dispatch_tracking_events', 'delivery_note_id',
            notes.map((note) => note.id), 'recorded_at DESC', 400
          ),
        ]);
        const lineMap = new Map<string, DeliveryNoteLineRecord[]>();
        for (const ln of deliveryLines) {
          const arr = lineMap.get(ln.delivery_note_id) || [];
          arr.push(ln);
          lineMap.set(ln.delivery_note_id, arr);
        }
        const evMap = new Map<string, DispatchTrackingEventRecord[]>();
        for (const ev of trackingEvents) {
          const arr = evMap.get(ev.delivery_note_id) || [];
          arr.push(ev);
          evMap.set(ev.delivery_note_id, arr);
        }
        for (const dn of notes) {
          (dn as DeliveryNoteRecord & { events?: DispatchTrackingEventRecord[] }).lines =
            lineMap.get(dn.id) || [];
          (dn as DeliveryNoteRecord & { events?: DispatchTrackingEventRecord[] }).events =
            evMap.get(dn.id) || [];
        }
      }
      return jsonResponse({ ok: true, business_id: businessId, delivery_notes: notes });
    });

    router.post('/api/v2/fulfillment/delivery-notes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const dispatchDate = cleanText(body.dispatch_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, branchId, 'FULFILLMENT', dispatchDate);

      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const recipientName = cleanText(body.recipient_name, 120);
      if (!recipientName) {
        throw new GuardError(400, 'MISSING_RECIPIENT', 'recipient_name is required for a Delivery Note.');
      }

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const packListId = cleanText(body.pack_list_id, 64);
      const pickListId = cleanText(body.pick_list_id, 64);

      // Linked pick/pack lists drive reservation release at dispatch: same business and branch only.
      for (const [table, linkId, code] of [
        ['pick_lists', pickListId, 'PICK_NOT_FOUND'],
        ['pack_lists', packListId, 'PACK_NOT_FOUND'],
      ] as const) {
        if (!linkId) continue;
        const linked = await env.DB
          .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
          .bind(businessId, linkId)
          .first<{ branch_id: string }>();
        if (!linked || linked.branch_id !== branchId) {
          throw new GuardError(404, code, 'Linked list not found in this branch.');
        }
      }

      let inputLines: Array<{
        sku_id: string;
        sku_code: string;
        sku_name: string;
        unit: string;
        qty_dispatched: number;
        lot_or_serial: string | null;
      }> = [];

      if (Array.isArray(body.lines) && body.lines.length > 0) {
        inputLines = body.lines.map((raw, idx) => {
          const o = raw as Record<string, unknown>;
          const skuId = cleanText(o.sku_id, 64);
          const qty = Number(o.qty_dispatched || 0);
          if (!skuId || !Number.isFinite(qty) || qty <= 0) {
            throw new GuardError(400, 'INVALID_DN_LINE', `Line ${idx + 1} requires sku_id and qty_dispatched > 0.`);
          }
          return {
            sku_id: skuId,
            sku_code: cleanText(o.sku_code, 64) || skuId,
            sku_name: cleanText(o.sku_name, 140) || skuId,
            unit: cleanText(o.unit, 24) || 'unit',
            qty_dispatched: qty,
            lot_or_serial: cleanText(o.lot_or_serial, 64),
          };
        });
      } else if (packListId) {
        const pkLines = await env.DB
          .prepare('SELECT * FROM pack_list_lines WHERE business_id = ? AND pack_list_id = ? LIMIT 60')
          .bind(businessId, packListId)
          .all<PackListLineRecord>();
        for (const ln of pkLines.results || []) {
          inputLines.push({
            sku_id: ln.sku_id,
            sku_code: ln.sku_code,
            sku_name: ln.sku_name,
            unit: 'unit',
            qty_dispatched: Number(ln.packed_qty),
            lot_or_serial: ln.lot_or_serial ?? null,
          });
        }
      }

      if (inputLines.length === 0) {
        throw new GuardError(400, 'EMPTY_DELIVERY_NOTE', 'Delivery note requires at least one item line.');
      }

      const dnId = nextId('dn');
      const dnNo = cleanText(body.dn_no, 40) || pickCodeNo('DN');
      const trackingCode = cleanText(body.tracking_code, 40) || pickCodeNo('TRK');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const totalQty = inputLines.reduce((s, l) => s + l.qty_dispatched, 0);
      const stmts: D1Statement[] = [];

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO delivery_notes (
              id, business_id, branch_id, warehouse_id, dn_no, pick_list_id, pack_list_id,
              source_type, source_id, customer_id, recipient_name, recipient_phone, delivery_address,
              carrier_name, driver_name, driver_phone, vehicle_reg, tracking_code,
              dispatch_date, expected_delivery_date, status, total_qty, total_cost_minor,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            dnId,
            businessId,
            branchId,
            warehouseId,
            dnNo,
            pickListId,
            packListId,
            cleanText(body.source_type, 32) || 'MANUAL',
            cleanText(body.source_id, 64),
            cleanText(body.customer_id, 64),
            recipientName,
            cleanText(body.recipient_phone, 32),
            cleanText(body.delivery_address, 240),
            cleanText(body.carrier_name, 80),
            cleanText(body.driver_name, 80),
            cleanText(body.driver_phone, 32),
            cleanText(body.vehicle_reg, 32),
            trackingCode,
            dispatchDate,
            cleanText(body.expected_delivery_date, 16),
            totalQty,
            cleanText(body.notes, 240),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          )
      );

      for (const ln of inputLines) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO delivery_note_lines (
                id, delivery_note_id, business_id, sku_id, sku_code, sku_name,
                unit, qty_dispatched, qty_delivered, qty_returned,
                unit_cost_minor, line_cost_minor, lot_or_serial, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)`
            )
            .bind(
              nextId('dnl'),
              dnId,
              businessId,
              ln.sku_id,
              ln.sku_code,
              ln.sku_name,
              ln.unit,
              ln.qty_dispatched,
              ln.lot_or_serial,
              nowIso
            )
        );
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO dispatch_tracking_events (
              id, business_id, branch_id, delivery_note_id, event_type, status_after,
              location_name, notes, recorded_by, recorded_at, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'CREATED', 'DRAFT', ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('dev'),
            businessId,
            branchId,
            dnId,
            cleanText(body.origin_location, 120) || branchId,
            `Delivery Note ${dnNo} created`,
            actor,
            nowIso,
            `${idempotencyKey}:ev_created`,
            nowIso
          )
      );

      const result = {
        ok: true,
        delivery_note: {
          id: dnId,
          dn_no: dnNo,
          tracking_code: trackingCode,
          status: 'DRAFT',
          total_qty: totalQty,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'delivery_notes', dnId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/fulfillment/delivery-notes/:id/dispatch', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const dn = await env.DB
        .prepare('SELECT * FROM delivery_notes WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<DeliveryNoteRecord>();
      if (!dn) throw new GuardError(404, 'DN_NOT_FOUND', 'Delivery note not found.');
      if (dn.status !== 'DRAFT') {
        throw new GuardError(409, 'INVALID_DN_STATUS', `Delivery note ${dn.dn_no} is already ${dn.status}.`);
      }

      const dispatchDate = cleanText(body.dispatch_date, 16) || dn.dispatch_date || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, dn.branch_id, 'FULFILLMENT', dispatchDate);

      const dnLinesRes = await env.DB
        .prepare('SELECT * FROM delivery_note_lines WHERE business_id = ? AND delivery_note_id = ? LIMIT 60')
        .bind(businessId, dn.id)
        .all<DeliveryNoteLineRecord>();
      const dnLines = dnLinesRes.results || [];
      if (dnLines.length === 0) {
        throw new GuardError(400, 'EMPTY_DELIVERY_NOTE', 'Delivery note has no lines to dispatch.');
      }

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let totalCostMinor = 0;

      try {
        const issueBatch = await issueSkuStockForOperations(env.DB, {
          businessId,
          branchId: dn.branch_id,
          warehouseId: dn.warehouse_id,
          issueDate: dispatchDate,
          actorUid: actor,
          nowIso,
          operations: dnLines.map((line) => ({
            skuId: line.sku_id,
            qty: Number(line.qty_dispatched),
            issueId: dn.id,
            lotOrSerial: line.lot_or_serial,
          })),
        });
        stmts.push(...issueBatch.persist_statements);
        for (let i = 0; i < dnLines.length; i += 1) {
          const line = dnLines[i];
          const issued = issueBatch.results[i];
          totalCostMinor += issued.total_cost_minor;
          stmts.push(
            env.DB
              .prepare(
                `UPDATE delivery_note_lines
                 SET unit_cost_minor = ?, line_cost_minor = ?
                 WHERE business_id = ? AND id = ?`
              )
              .bind(issued.unit_cost_minor, issued.total_cost_minor, businessId, line.id)
          );
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      if (dn.pick_list_id) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE stock_reservations
               SET status = 'FULFILLED', qty_fulfilled = qty_reserved, updated_at = ?
               WHERE business_id = ? AND reference_id = ? AND status IN ('ACTIVE', 'PARTIAL')`
            )
            .bind(nowIso, businessId, dn.pick_list_id)
        );
        const pickLines = await env.DB
          .prepare('SELECT sku_id, requested_qty FROM pick_list_lines WHERE business_id = ? AND pick_list_id = ? LIMIT 60')
          .bind(businessId, dn.pick_list_id)
          .all<{ sku_id: string; requested_qty: number }>();
        for (const pl of pickLines.results || []) {
          stmts.push(
            env.DB
              .prepare(
                `UPDATE vendor_stock_levels
                 SET reserved_qty = MAX(0, reserved_qty - ?), updated_at = ?
                 WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
              )
              .bind(Number(pl.requested_qty), nowIso, businessId, pl.sku_id, dn.branch_id, dn.warehouse_id)
          );
        }
      }

      if (dn.pack_list_id) {
        stmts.push(
          env.DB
            .prepare(`UPDATE pack_lists SET status = 'HANDED_OVER', updated_at = ? WHERE business_id = ? AND id = ?`)
            .bind(nowIso, businessId, dn.pack_list_id)
        );
      }

      let dispatchJournalId: string | null = null;
      const rules = await loadOperationsRules(env.DB, businessId, 'FULFILLMENT');
      const postGit = readRuleBoolean(
        getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'DISPATCH_POST_GIT', dispatchDate),
        true
      );
      if (postGit && totalCostMinor > 0) {
        const gitAcct = readRuleAccountCode(
          getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'GIT_ACCOUNT_CODE', dispatchDate),
          '1320'
        );
        const invAcct = readRuleAccountCode(
          getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'INVENTORY_ACCOUNT_CODE', dispatchDate),
          '1300'
        );
        try {
          const plan = buildDispatchGitJournalInput({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, dn.branch_id),
            branch_id: dn.branch_id,
            delivery_note_id: dn.id,
            dn_no: dn.dn_no,
            entry_date: dispatchDate,
            total_cost_minor: totalCostMinor,
            git_account_code: gitAcct,
            inventory_account_code: invAcct,
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            plan.journal_input,
            `${idempotencyKey}:git_jnl`
          );
          dispatchJournalId = jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE delivery_notes
             SET status = 'DISPATCHED',
                 driver_name = COALESCE(?, driver_name),
                 driver_phone = COALESCE(?, driver_phone),
                 vehicle_reg = COALESCE(?, vehicle_reg),
                 carrier_name = COALESCE(?, carrier_name),
                 dispatch_date = ?,
                 total_cost_minor = ?,
                 dispatch_journal_id = ?,
                 dispatched_by = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            cleanText(body.driver_name, 80),
            cleanText(body.driver_phone, 32),
            cleanText(body.vehicle_reg, 32),
            cleanText(body.carrier_name, 80),
            dispatchDate,
            totalCostMinor,
            dispatchJournalId,
            actor,
            nowIso,
            businessId,
            dn.id
          ),
        env.DB
          .prepare(
            `INSERT INTO dispatch_tracking_events (
              id, business_id, branch_id, delivery_note_id, event_type, status_after,
              location_name, notes, recorded_by, recorded_at, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, 'DISPATCHED', 'DISPATCHED', ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('dev'),
            businessId,
            dn.branch_id,
            dn.id,
            cleanText(body.location_name, 120) || dn.branch_id,
            cleanText(body.notes, 240) || `Dispatched via ${cleanText(body.vehicle_reg, 32) || 'carrier'}`,
            actor,
            nowIso,
            `${idempotencyKey}:ev_disp`,
            nowIso
          )
      );

      const result = {
        ok: true,
        delivery_note_id: dn.id,
        dn_no: dn.dn_no,
        status: 'DISPATCHED' as DeliveryNoteStatus,
        total_cost_minor: totalCostMinor,
        dispatch_journal_id: dispatchJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'delivery_notes', dn.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: dn.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'fulfillment.delivery_note.dispatched',
        entityType: 'delivery_note',
        entityId: dn.id,
        payload: result,
        createdAt: nowIso,
      });
      return jsonResponse(result);
    });

    router.post('/api/v2/fulfillment/delivery-notes/:id/track', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const dn = await env.DB
        .prepare('SELECT * FROM delivery_notes WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<DeliveryNoteRecord>();
      if (!dn) throw new GuardError(404, 'DN_NOT_FOUND', 'Delivery note not found.');

      const eventType = String(body.event_type || '').trim().toUpperCase() as DispatchEventType;
      let nextStatus: DeliveryNoteStatus;
      try {
        nextStatus = resolveNextDeliveryStatus(dn.status, eventType);
      } catch (err) {
        rethrowDomainError(err);
      }

      const eventDate = cleanText(body.event_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, dn.branch_id, 'FULFILLMENT', eventDate);

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let deliveryJournalId = dn.delivery_journal_id || null;

      if ((nextStatus === 'DELIVERED' || nextStatus === 'RETURNED') && !dn.delivery_journal_id) {
        const dnLinesRes = await env.DB
          .prepare('SELECT * FROM delivery_note_lines WHERE business_id = ? AND delivery_note_id = ? LIMIT 60')
          .bind(businessId, dn.id)
          .all<DeliveryNoteLineRecord>();
        const dnLines = dnLinesRes.results || [];
        const deliveredMinor = nextStatus === 'DELIVERED' ? Number(dn.total_cost_minor || 0) : 0;
        const returnedMinor = nextStatus === 'RETURNED' ? Number(dn.total_cost_minor || 0) : 0;

        const returnReceipts = nextStatus === 'RETURNED'
          ? dnLines
              .map((line) => ({
                skuId: line.sku_id,
                qty: Number(line.qty_dispatched),
                unitCostMinor: Number(line.unit_cost_minor || 0),
                receiptId: dn.id,
                sourceType: 'FULFILLMENT_RETURN',
                lotOrSerial: line.lot_or_serial,
              }))
              .filter((receipt) => receipt.qty > 0)
          : [];
        if (returnReceipts.length > 0) {
          const received = await receiveSkuStockForOperationsBatch(env.DB, {
            businessId,
            branchId: dn.branch_id,
            warehouseId: dn.warehouse_id,
            receiptDate: eventDate,
            actorUid: actor,
            nowIso,
            receipts: returnReceipts,
          });
          stmts.push(...received.persist_statements);
        }

        for (const ln of dnLines) {
          const qtyDel = nextStatus === 'DELIVERED' ? Number(ln.qty_dispatched) : 0;
          const qtyRet = nextStatus === 'RETURNED' ? Number(ln.qty_dispatched) : 0;
          stmts.push(
            env.DB
              .prepare(
                `UPDATE delivery_note_lines
                 SET qty_delivered = ?, qty_returned = ?
                 WHERE business_id = ? AND id = ?`
              )
              .bind(qtyDel, qtyRet, businessId, ln.id)
          );
        }

        if (dn.dispatch_journal_id && (deliveredMinor > 0 || returnedMinor > 0)) {
          const rules = await loadOperationsRules(env.DB, businessId, 'FULFILLMENT');
          const gitAcct = readRuleAccountCode(
            getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'GIT_ACCOUNT_CODE', eventDate),
            '1320'
          );
          const cogsAcct = readRuleAccountCode(
            getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'COGS_ACCOUNT_CODE', eventDate),
            '5010'
          );
          const invAcct = readRuleAccountCode(
            getEffectiveRule(rules, businessId, dn.branch_id, 'FULFILLMENT', 'INVENTORY_ACCOUNT_CODE', eventDate),
            '1300'
          );
          try {
            const plan = buildDeliveryCogsJournalInput({
              business_id: businessId,
              legal_entity_id: resolveLegalEntityId(ctx, dn.branch_id),
              branch_id: dn.branch_id,
              delivery_note_id: dn.id,
              dn_no: dn.dn_no,
              entry_date: eventDate,
              delivered_cost_minor: deliveredMinor,
              returned_cost_minor: returnedMinor,
              git_account_code: gitAcct,
              cogs_account_code: cogsAcct,
              inventory_account_code: invAcct,
              created_by: actor,
            });
            const jRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              plan.journal_input,
              `${idempotencyKey}:dlv_jnl`
            );
            deliveryJournalId = jRes.journal_id;
            stmts.push(...jRes.statements);
          } catch (err) {
            rethrowDomainError(err);
          }
        }
      }

      const eventId = nextId('dev');
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO dispatch_tracking_events (
              id, business_id, branch_id, delivery_note_id, event_type, status_after,
              location_name, latitude, longitude, notes, recorded_by, recorded_at,
              idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            eventId,
            businessId,
            dn.branch_id,
            dn.id,
            eventType,
            nextStatus,
            cleanText(body.location_name, 120),
            typeof body.latitude === 'number' ? body.latitude : null,
            typeof body.longitude === 'number' ? body.longitude : null,
            cleanText(body.notes, 240),
            actor,
            nowIso,
            `${idempotencyKey}:ev_track`,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE delivery_notes
             SET status = ?,
                 delivered_at = CASE WHEN ? = 'DELIVERED' THEN ? ELSE delivered_at END,
                 signed_by = COALESCE(?, signed_by),
                 pod_notes = COALESCE(?, pod_notes),
                 delivered_by = CASE WHEN ? = 'DELIVERED' THEN ? ELSE delivered_by END,
                 delivery_journal_id = COALESCE(?, delivery_journal_id),
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            nextStatus,
            nextStatus,
            nowIso,
            cleanText(body.signed_by, 120),
            cleanText(body.pod_notes, 240),
            nextStatus,
            actor,
            deliveryJournalId,
            nowIso,
            businessId,
            dn.id
          )
      );

      const result = {
        ok: true,
        delivery_note_id: dn.id,
        event_id: eventId,
        event_type: eventType,
        status: nextStatus,
        delivery_journal_id: deliveryJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'dispatch_tracking_events', eventId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });
  },
};
