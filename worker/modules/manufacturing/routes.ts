import {
  buildProductionCompletionJournalPlan,
  buildProductionIssueJournalInput,
  buildProductionLabourJournalInput,
  computeBomStandardCosts,
  computeProductionVariances,
  explodeBomRequirements,
  type BillOfMaterialsRecord,
  type BomComponentRecord,
  type BomOperationRecord,
  type ProductionCostVarianceRecord,
  type ProductionOrderLabourRecord,
  type ProductionOrderMaterialRecord,
  type ProductionOrderRecord,
} from '../../../src/shared/manufacturing/bomEngine.ts';
import {
  readRuleAccountCode,
  readRuleBoolean,
  readRuleBps,
} from '../../../src/shared/engineSwitches.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  assertEngineEnabled,
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  buildJournalStatementsForBusinessBatch,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  getEffectiveRule,
  issueSkuStockForOperations,
  loadOperationsRules,
  nextId,
  readJsonBody,
  receiveSkuStockForOperation,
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
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

function genOrderNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

export const manufacturingModule: WorkerModule = {
  name: 'manufacturing',
  register(router) {
    // 1. Rules (GET / POST)
    router.get('/api/v2/manufacturing/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const rules = await loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION');
      const visibleRules = rules.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*');
      const asOf = todayIsoDate();
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        rules: visibleRules,
        effective: {
          overhead_absorption_rate_bps: readRuleBps(
            getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'OVERHEAD_ABSORPTION_RATE_BPS', asOf),
            0
          ),
          variance_alert_threshold_bps: readRuleBps(
            getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'VARIANCE_ALERT_THRESHOLD_BPS', asOf),
            500
          ),
          auto_post_variance_on_complete: readRuleBoolean(
            getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'AUTO_POST_VARIANCE_ON_COMPLETE', asOf),
            true
          ),
          wip_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'WIP_ACCOUNT_CODE', asOf),
            '1345'
          ),
          variance_account_code: readRuleAccountCode(
            getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'VARIANCE_ACCOUNT_CODE', asOf),
            '5112'
          ),
        },
      });
    });

    router.post('/api/v2/manufacturing/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 64);
      if (!ruleCode) throw new GuardError(400, 'INVALID_RULE', 'rule_code is required.');
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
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
            ) VALUES (?, ?, ?, 'BOM_PRODUCTION', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            cleanText(body.effective_to, 16),
            verStatus,
            cleanText(body.description, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'operations_engine_rules',
          id,
          result,
          nowIso
        ),
      ]);
      return jsonResponse(result, 201);
    });

    // 2. Bills of Materials (GET / POST / Explode preview)
    router.get('/api/v2/manufacturing/boms', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const res = await env.DB
        .prepare(
          `SELECT * FROM bill_of_materials
           WHERE business_id = ?${branchClause}
           ORDER BY updated_at DESC LIMIT 80`
        )
        .bind(...(branchId ? [businessId, branchId] : [businessId]))
        .all<BillOfMaterialsRecord>();
      const boms = res.results || [];
      if (boms.length > 0) {
        const [compRes, opRes] = await Promise.all([
          env.DB
            .prepare(`SELECT * FROM bom_components
              WHERE business_id = ? AND bom_id IN (
                SELECT id FROM bill_of_materials WHERE business_id = ?${branchClause}
              ) ORDER BY line_no ASC LIMIT 500`)
            .bind(...(branchId ? [businessId, businessId, branchId] : [businessId, businessId]))
            .all<BomComponentRecord>(),
          env.DB
            .prepare(`SELECT * FROM bom_operations
              WHERE business_id = ? AND bom_id IN (
                SELECT id FROM bill_of_materials WHERE business_id = ?${branchClause}
              ) ORDER BY seq_no ASC LIMIT 300`)
            .bind(...(branchId ? [businessId, businessId, branchId] : [businessId, businessId]))
            .all<BomOperationRecord>(),
        ]);
        const compMap = new Map<string, BomComponentRecord[]>();
        for (const c of compRes.results || []) {
          const arr = compMap.get(c.bom_id) || [];
          arr.push(c);
          compMap.set(c.bom_id, arr);
        }
        const opMap = new Map<string, BomOperationRecord[]>();
        for (const o of opRes.results || []) {
          const arr = opMap.get(o.bom_id) || [];
          arr.push(o);
          opMap.set(o.bom_id, arr);
        }
        for (const b of boms) {
          b.components = compMap.get(b.id) || [];
          b.operations = opMap.get(b.id) || [];
        }
      }
      return jsonResponse({ ok: true, business_id: businessId, boms });
    });

    router.post('/api/v2/manufacturing/boms', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, branchId, 'BOM_PRODUCTION', effectiveFrom);

      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);

      const finishedSkuId = cleanText(body.finished_sku_id, 64);
      const name = cleanText(body.name, 140);
      const rawComponents = Array.isArray(body.components) ? body.components : [];
      if (!finishedSkuId || !name || rawComponents.length === 0) {
        throw new GuardError(
          400,
          'INVALID_BOM',
          'finished_sku_id, name, and at least one component are required.'
        );
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION');
      const defaultOhBps = readRuleBps(
        getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'OVERHEAD_ABSORPTION_RATE_BPS', effectiveFrom),
        0
      );

      const components = rawComponents.map((c, idx) => {
        const obj = c as Record<string, unknown>;
        const matSkuId = cleanText(obj.material_sku_id, 64);
        const qtyMilli = Math.trunc(Number(obj.qty_per_batch_milli || 0));
        if (!matSkuId || qtyMilli <= 0) {
          throw new GuardError(400, 'INVALID_BOM_COMPONENT', `Component ${idx + 1} needs material_sku_id and qty_per_batch_milli > 0.`);
        }
        return {
          material_sku_id: matSkuId,
          material_sku_code: cleanText(obj.material_sku_code, 64) || matSkuId,
          material_sku_name: cleanText(obj.material_sku_name, 140) || matSkuId,
          unit: cleanText(obj.unit, 24) || 'unit',
          qty_per_batch_milli: qtyMilli,
          scrap_bps: Math.max(0, Math.min(5000, Math.trunc(Number(obj.scrap_bps || 0)))),
          std_unit_cost_minor: Math.max(0, Math.trunc(Number(obj.std_unit_cost_minor || 0))),
          is_optional: Boolean(obj.is_optional),
          notes: cleanText(obj.notes, 140),
        };
      });

      const rawOps = Array.isArray(body.operations) ? body.operations : [];
      const operations = rawOps.map((op, idx) => {
        const obj = op as Record<string, unknown>;
        return {
          operation_name: cleanText(obj.operation_name, 120) || `Step ${idx + 1}`,
          work_centre: cleanText(obj.work_centre, 64) || 'MAIN_FLOOR',
          std_hours_milli: Math.max(0, Math.trunc(Number(obj.std_hours_milli || 0))),
          labour_rate_minor_per_hr: Math.max(0, Math.trunc(Number(obj.labour_rate_minor_per_hr || 0))),
          machine_rate_minor_per_hr: Math.max(0, Math.trunc(Number(obj.machine_rate_minor_per_hr || 0))),
          overhead_bps: Math.max(0, Math.trunc(Number(obj.overhead_bps || defaultOhBps))),
          notes: cleanText(obj.notes, 140),
        };
      });

      const stdCosts = computeBomStandardCosts({
        components,
        operations,
        defaultOverheadRateBps: defaultOhBps,
      });

      const bomId = nextId('bom');
      const bomCode = cleanText(body.bom_code, 40) || genOrderNo('BOM');
      const revision = Math.max(1, Math.trunc(Number(body.revision || 1)));
      const outputQty = Math.max(0.001, Number(body.output_qty || 1));
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO bill_of_materials (
              id, business_id, branch_id, bom_code, name, finished_sku_id,
              finished_sku_code, finished_sku_name, revision, output_qty, output_unit,
              std_batch_cost_minor, std_labour_cost_minor, std_overhead_cost_minor,
              effective_from, effective_to, verification_status, status, notes,
              created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
          )
          .bind(
            bomId,
            businessId,
            branchId,
            bomCode,
            name,
            finishedSkuId,
            cleanText(body.finished_sku_code, 64) || finishedSkuId,
            cleanText(body.finished_sku_name, 140) || name,
            revision,
            outputQty,
            cleanText(body.output_unit, 24) || 'unit',
            stdCosts.std_batch_cost_minor,
            stdCosts.std_labour_cost_minor,
            stdCosts.std_overhead_cost_minor,
            effectiveFrom,
            cleanText(body.effective_to, 16),
            verStatus,
            cleanText(body.notes, 240),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          ),
      ];

      components.forEach((c, idx) => {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO bom_components (
                id, bom_id, business_id, line_no, material_sku_id, material_sku_code,
                material_sku_name, unit, qty_per_batch_milli, scrap_bps, std_unit_cost_minor,
                is_optional, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('bomc'),
              bomId,
              businessId,
              idx + 1,
              c.material_sku_id,
              c.material_sku_code,
              c.material_sku_name,
              c.unit,
              c.qty_per_batch_milli,
              c.scrap_bps,
              c.std_unit_cost_minor,
              c.is_optional ? 1 : 0,
              c.notes,
              nowIso
            )
        );
      });

      operations.forEach((op, idx) => {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO bom_operations (
                id, bom_id, business_id, seq_no, operation_name, work_centre,
                std_hours_milli, labour_rate_minor_per_hr, machine_rate_minor_per_hr,
                overhead_bps, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('bomo'),
              bomId,
              businessId,
              idx + 1,
              op.operation_name,
              op.work_centre,
              op.std_hours_milli,
              op.labour_rate_minor_per_hr,
              op.machine_rate_minor_per_hr,
              op.overhead_bps,
              op.notes,
              nowIso
            )
        );
      });

      const result = {
        ok: true,
        bom: {
          id: bomId,
          bom_code: bomCode,
          name,
          revision,
          output_qty: outputQty,
          std_batch_cost_minor: stdCosts.std_batch_cost_minor,
          std_labour_cost_minor: stdCosts.std_labour_cost_minor,
          std_overhead_cost_minor: stdCosts.std_overhead_cost_minor,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdempotencyKey, 'bill_of_materials', bomId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    router.get('/api/v2/manufacturing/boms/:id/explode', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const bom = await env.DB
        .prepare('SELECT * FROM bill_of_materials WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<BillOfMaterialsRecord>();
      if (!bom) throw new GuardError(404, 'BOM_NOT_FOUND', 'BOM not found.');
      const branchId = resolveBranchId(ctx, bom.branch_id);
      requirePermission(ctx, 'reports.view', branchId);
      const qty = Number(url.searchParams.get('qty') || 1);
      const [compRes, opRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM bom_components WHERE business_id = ? AND bom_id = ? ORDER BY line_no ASC LIMIT 80')
          .bind(businessId, bom.id)
          .all<BomComponentRecord>(),
        env.DB
          .prepare('SELECT * FROM bom_operations WHERE business_id = ? AND bom_id = ? ORDER BY seq_no ASC LIMIT 40')
          .bind(businessId, bom.id)
          .all<BomOperationRecord>(),
      ]);

      try {
        const explosion = explodeBomRequirements({
          bom,
          components: compRes.results || [],
          operations: opRes.results || [],
          planned_qty: qty,
        });
        return jsonResponse({ ok: true, bom_id: bom.id, explosion });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 3. Production Orders (GET / POST / Issue Materials / Record Labour / Complete + Variances)
    router.get('/api/v2/manufacturing/production-orders', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const status = cleanText(url.searchParams.get('status'), 32);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const ordersSql = status
        ? `SELECT * FROM production_orders WHERE business_id = ? AND status = ?${branchClause}
           ORDER BY order_date DESC, created_at DESC LIMIT 80`
        : `SELECT * FROM production_orders WHERE business_id = ?${branchClause}
           ORDER BY order_date DESC, created_at DESC LIMIT 80`;
      const orderBindings = status
        ? (branchId ? [businessId, status, branchId] : [businessId, status])
        : (branchId ? [businessId, branchId] : [businessId]);
      const ordersRes = await env.DB.prepare(ordersSql).bind(...orderBindings).all<ProductionOrderRecord>();

      const orders = ordersRes.results || [];
      if (orders.length > 0) {
        const childScopeClause = branchId ? ' AND branch_id = ?' : '';
        const childBindings = branchId
          ? [businessId, businessId, branchId, branchId]
          : [businessId, businessId];
        const [matsRes, labRes, varRes] = await Promise.all([
          env.DB
            .prepare(`SELECT * FROM production_order_materials WHERE business_id = ? AND production_order_id IN (
              SELECT id FROM production_orders WHERE business_id = ?${branchClause}
            )${childScopeClause} LIMIT 400`)
            .bind(...childBindings)
            .all<ProductionOrderMaterialRecord>(),
          env.DB
            .prepare(`SELECT * FROM production_order_labour WHERE business_id = ? AND production_order_id IN (
              SELECT id FROM production_orders WHERE business_id = ?${branchClause}
            )${childScopeClause} ORDER BY work_date DESC LIMIT 300`)
            .bind(...childBindings)
            .all<ProductionOrderLabourRecord>(),
          env.DB
            .prepare(`SELECT * FROM production_cost_variances WHERE business_id = ? AND production_order_id IN (
              SELECT id FROM production_orders WHERE business_id = ?${branchClause}
            )${childScopeClause} ORDER BY entry_date DESC LIMIT 100`)
            .bind(...childBindings)
            .all<ProductionCostVarianceRecord>(),
        ]);
        const matMap = new Map<string, ProductionOrderMaterialRecord[]>();
        for (const m of matsRes.results || []) {
          const arr = matMap.get(m.production_order_id) || [];
          arr.push(m);
          matMap.set(m.production_order_id, arr);
        }
        const labMap = new Map<string, ProductionOrderLabourRecord[]>();
        for (const l of labRes.results || []) {
          const arr = labMap.get(l.production_order_id) || [];
          arr.push(l);
          labMap.set(l.production_order_id, arr);
        }
        const varMap = new Map<string, ProductionCostVarianceRecord[]>();
        for (const v of varRes.results || []) {
          const arr = varMap.get(v.production_order_id) || [];
          arr.push(v);
          varMap.set(v.production_order_id, arr);
        }
        for (const o of orders) {
          (o as ProductionOrderRecord & {
            materials?: ProductionOrderMaterialRecord[];
            labour?: ProductionOrderLabourRecord[];
            variances?: ProductionCostVarianceRecord[];
          }).materials = matMap.get(o.id) || [];
          (o as ProductionOrderRecord & {
            labour?: ProductionOrderLabourRecord[];
          }).labour = labMap.get(o.id) || [];
          (o as ProductionOrderRecord & {
            variances?: ProductionCostVarianceRecord[];
          }).variances = varMap.get(o.id) || [];
        }
      }
      return jsonResponse({ ok: true, business_id: businessId, production_orders: orders });
    });

    router.post('/api/v2/manufacturing/production-orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const orderDate = cleanText(body.order_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, branchId, 'BOM_PRODUCTION', orderDate);

      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const bomId = cleanText(body.bom_id, 64);
      const plannedQty = Number(body.planned_qty || 0);
      if (!bomId || !Number.isFinite(plannedQty) || plannedQty <= 0) {
        throw new GuardError(400, 'INVALID_PRODUCTION_ORDER', 'bom_id and planned_qty > 0 are required.');
      }

      const [bom, compRes, opRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM bill_of_materials WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, bomId)
          .first<BillOfMaterialsRecord>(),
        env.DB
          .prepare('SELECT * FROM bom_components WHERE business_id = ? AND bom_id = ? ORDER BY line_no ASC LIMIT 80')
          .bind(businessId, bomId)
          .all<BomComponentRecord>(),
        env.DB
          .prepare('SELECT * FROM bom_operations WHERE business_id = ? AND bom_id = ? ORDER BY seq_no ASC LIMIT 40')
          .bind(businessId, bomId)
          .all<BomOperationRecord>(),
      ]);
      if (!bom) throw new GuardError(404, 'BOM_NOT_FOUND', 'Bill of Materials not found.');
      if (resolveBranchId(ctx, bom.branch_id) !== branchId) {
        throw new GuardError(404, 'BOM_NOT_FOUND', 'Bill of Materials not found in the selected branch.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION');
      const defaultOhBps = readRuleBps(
        getEffectiveRule(rules, businessId, branchId, 'BOM_PRODUCTION', 'OVERHEAD_ABSORPTION_RATE_BPS', orderDate),
        0
      );

      let explosion;
      try {
        explosion = explodeBomRequirements({
          bom,
          components: compRes.results || [],
          operations: opRes.results || [],
          planned_qty: plannedQty,
          default_overhead_rate_bps: defaultOhBps,
        });
      } catch (err) {
        rethrowDomainError(err);
      }

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const orderId = nextId('pro');
      const orderNo = cleanText(body.order_no, 40) || genOrderNo('PRO');
      const status = body.release_immediately === false ? 'DRAFT' : 'RELEASED';
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO production_orders (
              id, business_id, branch_id, warehouse_id, order_no, bom_id,
              finished_sku_id, finished_sku_code, finished_sku_name,
              project_id, cost_centre_id, order_date, start_date, due_date,
              status, planned_qty, produced_qty, scrap_qty,
              std_material_minor, std_labour_minor, std_overhead_minor,
              actual_material_minor, actual_labour_minor, actual_overhead_minor,
              wip_balance_minor, finished_unit_cost_minor, total_variance_minor,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            orderId,
            businessId,
            branchId,
            warehouseId,
            orderNo,
            bom.id,
            bom.finished_sku_id,
            bom.finished_sku_code,
            bom.finished_sku_name,
            cleanText(body.project_id, 64),
            cleanText(body.cost_centre_id, 64),
            orderDate,
            cleanText(body.start_date, 16) || orderDate,
            cleanText(body.due_date, 16),
            status,
            plannedQty,
            explosion.std_material_minor,
            explosion.std_labour_minor,
            explosion.std_overhead_minor,
            cleanText(body.notes, 240),
            actor,
            idempotencyKey,
            nowIso,
            nowIso
          ),
      ];

      for (const ln of explosion.lines) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO production_order_materials (
                id, production_order_id, business_id, branch_id, warehouse_id,
                material_sku_id, material_sku_code, material_sku_name,
                required_qty, issued_qty, scrap_qty,
                std_unit_cost_minor, actual_unit_cost_minor,
                std_total_minor, actual_total_minor, updated_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 0, ?, ?)`
            )
            .bind(
              nextId('prom'),
              orderId,
              businessId,
              branchId,
              warehouseId,
              ln.material_sku_id,
              ln.material_sku_code,
              ln.material_sku_name,
              ln.required_qty,
              ln.std_unit_cost_minor,
              ln.std_total_minor,
              nowIso,
              nowIso
            )
        );
      }

      const result = {
        ok: true,
        production_order: {
          id: orderId,
          order_no: orderNo,
          status,
          planned_qty: plannedQty,
          std_material_minor: explosion.std_material_minor,
          std_labour_minor: explosion.std_labour_minor,
          std_overhead_minor: explosion.std_overhead_minor,
        },
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'production_orders', orderId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // Issue raw materials from inventory to WIP (Dr 1345 / Cr 1300)
    router.post('/api/v2/manufacturing/production-orders/:id/issue-materials', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const order = await env.DB
        .prepare('SELECT * FROM production_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProductionOrderRecord>();
      if (!order) throw new GuardError(404, 'PROD_ORDER_NOT_FOUND', 'Production order not found.');
      const branchId = resolveBranchId(ctx, order.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);
      if (order.status === 'COMPLETED' || order.status === 'CLOSED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_ORDER_STATUS', `Cannot issue materials to ${order.status} order.`);
      }

      const issueDate = cleanText(body.issue_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, order.branch_id, 'BOM_PRODUCTION', issueDate);

      const matsRes = await env.DB
        .prepare('SELECT * FROM production_order_materials WHERE business_id = ? AND production_order_id = ? AND branch_id = ? LIMIT 80')
        .bind(businessId, order.id, branchId)
        .all<ProductionOrderMaterialRecord>();
      const mats = matsRes.results || [];
      if (mats.length === 0) {
        throw new GuardError(400, 'NO_MATERIALS', 'Production order has no material requirements.');
      }

      const overrides = new Map<string, { qty: number; lot_or_serial?: string | null }>();
      if (Array.isArray(body.lines)) {
        for (const r of body.lines) {
          const obj = r as Record<string, unknown>;
          const skuId = cleanText(obj.material_sku_id, 64);
          const qty = Number(obj.issue_qty || obj.qty || 0);
          if (skuId && Number.isFinite(qty) && qty > 0) {
            overrides.set(skuId, { qty, lot_or_serial: cleanText(obj.lot_or_serial, 64) });
          }
        }
      }

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let batchMaterialCostMinor = 0;
      const issuedLines: Array<{ material_sku_id: string; qty_issued: number; cost_minor: number }> = [];

      const issuePlans = mats.flatMap((material) => {
        const override = overrides.get(material.material_sku_id);
        const remainingRequired = Math.max(0, Number(material.required_qty) - Number(material.issued_qty));
        const qtyToIssue = override ? override.qty : remainingRequired;
        return qtyToIssue > 0
          ? [{ material, qtyToIssue, lotOrSerial: override?.lot_or_serial ?? material.lot_or_serial }]
          : [];
      });

      try {
        const issueBatch = await issueSkuStockForOperations(env.DB, {
          businessId,
          branchId: order.branch_id,
          warehouseId: order.warehouse_id,
          issueDate,
          actorUid: actor,
          nowIso,
          operations: issuePlans.map((plan) => ({
            skuId: plan.material.material_sku_id,
            qty: plan.qtyToIssue,
            issueId: order.id,
            lotOrSerial: plan.lotOrSerial,
          })),
        });
        stmts.push(...issueBatch.persist_statements);

        for (let index = 0; index < issuePlans.length; index += 1) {
          const plan = issuePlans[index];
          const issued = issueBatch.results[index];
          if (!issued) {
            throw new Error(`Missing valuation result for material SKU ${plan.material.material_sku_id}.`);
          }
          const material = plan.material;
          const qtyToIssue = plan.qtyToIssue;
          batchMaterialCostMinor += issued.total_cost_minor;

          const nextIssuedQty = Number(material.issued_qty) + qtyToIssue;
          const nextActualTotal = Math.trunc(Number(material.actual_total_minor || 0)) + issued.total_cost_minor;
          const nextActualUnit = nextIssuedQty > 0 ? Math.round(nextActualTotal / nextIssuedQty) : 0;

          stmts.push(
            env.DB
              .prepare(
                `UPDATE production_order_materials
                 SET issued_qty = ?, actual_unit_cost_minor = ?, actual_total_minor = ?,
                     lot_or_serial = COALESCE(?, lot_or_serial), updated_at = ?
                 WHERE business_id = ? AND id = ? AND branch_id = ?`
              )
              .bind(
                nextIssuedQty,
                nextActualUnit,
                nextActualTotal,
                overrides.get(material.material_sku_id)?.lot_or_serial ?? null,
                nowIso,
                businessId,
                material.id,
                branchId
              )
          );
          issuedLines.push({
            material_sku_id: material.material_sku_id,
            qty_issued: qtyToIssue,
            cost_minor: issued.total_cost_minor,
          });
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      if (issuedLines.length === 0 || batchMaterialCostMinor <= 0) {
        throw new GuardError(400, 'NOTHING_TO_ISSUE', 'No remaining material quantity or zero cost to issue.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION');
      const wipAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'WIP_ACCOUNT_CODE', issueDate),
        '1345'
      );
      const rawAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'RAW_INV_ACCOUNT_CODE', issueDate),
        '1300'
      );

      let issueJournalId: string;
      try {
        const plan = buildProductionIssueJournalInput({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          production_order_id: order.id,
          order_no: order.order_no,
          entry_date: issueDate,
          material_cost_minor: batchMaterialCostMinor,
          wip_account_code: wipAcct,
          raw_inventory_account_code: rawAcct,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journal_input,
          `${scopedIdempotencyKey}:piss`
        );
        issueJournalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE production_orders
             SET status = 'IN_PROGRESS',
                 actual_material_minor = actual_material_minor + ?,
                 wip_balance_minor = wip_balance_minor + ?,
                 issue_journal_id = COALESCE(issue_journal_id, ?),
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            batchMaterialCostMinor,
            batchMaterialCostMinor,
            issueJournalId,
            nowIso,
            businessId,
            order.id,
            branchId
          )
      );

      const result = {
        ok: true,
        production_order_id: order.id,
        status: 'IN_PROGRESS',
        issued_cost_minor: batchMaterialCostMinor,
        issued_lines: issuedLines,
        issue_journal_id: issueJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdempotencyKey, 'production_orders', order.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: order.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'manufacturing.production_order.materials_issued',
        entityType: 'production_order',
        entityId: order.id,
        payload: result,
        createdAt: nowIso,
      });
      return jsonResponse(result);
    });

    // Record direct labour & overhead absorption into WIP (Dr 1345 / Cr 2250 + 5238)
    router.post('/api/v2/manufacturing/production-orders/:id/record-labour', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const order = await env.DB
        .prepare('SELECT * FROM production_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProductionOrderRecord>();
      if (!order) throw new GuardError(404, 'PROD_ORDER_NOT_FOUND', 'Production order not found.');
      const branchId = resolveBranchId(ctx, order.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);
      if (order.status === 'COMPLETED' || order.status === 'CLOSED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_ORDER_STATUS', `Cannot log labour on ${order.status} order.`);
      }

      const workDate = cleanText(body.work_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, order.branch_id, 'BOM_PRODUCTION', workDate);

      const actualHoursMilli = Math.trunc(Number(body.actual_hours_milli || 0));
      const actualRateMinor = Math.max(0, Math.trunc(Number(body.actual_rate_minor || 0)));
      if (actualHoursMilli <= 0 || actualRateMinor <= 0) {
        throw new GuardError(400, 'INVALID_LABOUR', 'actual_hours_milli and actual_rate_minor must be > 0.');
      }

      const rules = await loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION');
      const ohRateBps = readRuleBps(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'OVERHEAD_ABSORPTION_RATE_BPS', workDate),
        0
      );
      const wipAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'WIP_ACCOUNT_CODE', workDate),
        '1345'
      );
      const labCreditAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'LABOUR_CREDIT_ACCOUNT_CODE', workDate),
        '2250'
      );
      const ohCreditAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'OVERHEAD_CREDIT_ACCOUNT_CODE', workDate),
        '5238'
      );

      const labourCostMinor = Math.round((actualHoursMilli * actualRateMinor) / 1000);
      const overheadCostMinor =
        body.overhead_cost_minor !== undefined && body.overhead_cost_minor !== null
          ? Math.max(0, Math.trunc(Number(body.overhead_cost_minor)))
          : Math.round((labourCostMinor * ohRateBps) / 10_000);

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let journalId: string;

      try {
        const plan = buildProductionLabourJournalInput({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          production_order_id: order.id,
          order_no: order.order_no,
          entry_date: workDate,
          labour_cost_minor: labourCostMinor,
          overhead_cost_minor: overheadCostMinor,
          wip_account_code: wipAcct,
          labour_credit_account_code: labCreditAcct,
          overhead_credit_account_code: ohCreditAcct,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journal_input,
          `${scopedIdempotencyKey}:plab`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const labourId = nextId('prol');
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO production_order_labour (
              id, production_order_id, business_id, branch_id, work_date,
              staff_id, staff_name, operation_name, std_hours_milli, actual_hours_milli,
              std_rate_minor, actual_rate_minor, labour_cost_minor, overhead_cost_minor,
              journal_id, notes, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            labourId,
            order.id,
            businessId,
            order.branch_id,
            workDate,
            cleanText(body.staff_id, 64),
            cleanText(body.staff_name, 100) || 'Production Team',
            cleanText(body.operation_name, 100) || 'Assembly',
            Math.max(0, Math.trunc(Number(body.std_hours_milli || actualHoursMilli))),
            actualHoursMilli,
            Math.max(0, Math.trunc(Number(body.std_rate_minor || actualRateMinor))),
            actualRateMinor,
            labourCostMinor,
            overheadCostMinor,
            journalId,
            cleanText(body.notes, 200),
            actor,
            `${idempotencyKey}:lab_row`,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE production_orders
             SET status = 'IN_PROGRESS',
                 actual_labour_minor = actual_labour_minor + ?,
                 actual_overhead_minor = actual_overhead_minor + ?,
                 wip_balance_minor = wip_balance_minor + ?,
                 labour_journal_id = COALESCE(labour_journal_id, ?),
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            labourCostMinor,
            overheadCostMinor,
            labourCostMinor + overheadCostMinor,
            journalId,
            nowIso,
            businessId,
            order.id,
            branchId
          )
      );

      const result = {
        ok: true,
        production_order_id: order.id,
        labour_id: labourId,
        labour_cost_minor: labourCostMinor,
        overhead_cost_minor: overheadCostMinor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdempotencyKey, 'production_order_labour', labourId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // Complete production order: WIP (1345) -> Finished Goods (1300) + Cost Variances (5112)
    router.post('/api/v2/manufacturing/production-orders/:id/complete', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const order = await env.DB
        .prepare('SELECT * FROM production_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ProductionOrderRecord>();
      if (!order) throw new GuardError(404, 'PROD_ORDER_NOT_FOUND', 'Production order not found.');
      const branchId = resolveBranchId(ctx, order.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay);
      if (order.status === 'COMPLETED' || order.status === 'CLOSED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_ORDER_STATUS', `Production order is already ${order.status}.`);
      }

      const completionDate = cleanText(body.completion_date, 16) || todayIsoDate();
      await assertEngineEnabled(env.DB, businessId, order.branch_id, 'BOM_PRODUCTION', completionDate);

      const producedQty = Number(body.produced_qty || order.planned_qty);
      const scrapQty = Math.max(0, Number(body.scrap_qty || 0));
      if (!Number.isFinite(producedQty) || producedQty <= 0) {
        throw new GuardError(400, 'INVALID_QUANTITY', 'produced_qty must be > 0.');
      }

      const [matsRes, labRes, rules] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM production_order_materials WHERE business_id = ? AND production_order_id = ? AND branch_id = ? LIMIT 80')
          .bind(businessId, order.id, branchId)
          .all<ProductionOrderMaterialRecord>(),
        env.DB
          .prepare('SELECT * FROM production_order_labour WHERE business_id = ? AND production_order_id = ? AND branch_id = ? LIMIT 100')
          .bind(businessId, order.id, branchId)
          .all<ProductionOrderLabourRecord>(),
        loadOperationsRules(env.DB, businessId, 'BOM_PRODUCTION'),
      ]);

      const variances = computeProductionVariances({
        planned_qty: Number(order.planned_qty),
        produced_qty: producedQty,
        materials: matsRes.results || [],
        labour_logs: labRes.results || [],
        std_material_minor: Number(order.std_material_minor),
        std_labour_minor: Number(order.std_labour_minor),
        std_overhead_minor: Number(order.std_overhead_minor),
        actual_material_minor: Number(order.actual_material_minor),
        actual_labour_minor: Number(order.actual_labour_minor),
        actual_overhead_minor: Number(order.actual_overhead_minor),
      });

      const postVariance =
        body.post_variance !== undefined
          ? Boolean(body.post_variance)
          : readRuleBoolean(
              getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'AUTO_POST_VARIANCE_ON_COMPLETE', completionDate),
              true
            );
      const fgAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'FG_INV_ACCOUNT_CODE', completionDate),
        '1300'
      );
      const wipAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'WIP_ACCOUNT_CODE', completionDate),
        '1345'
      );
      const varAcct = readRuleAccountCode(
        getEffectiveRule(rules, businessId, order.branch_id, 'BOM_PRODUCTION', 'VARIANCE_ACCOUNT_CODE', completionDate),
        '5112'
      );

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];

      let plan;
      try {
        plan = buildProductionCompletionJournalPlan({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          production_order_id: order.id,
          order_no: order.order_no,
          entry_date: completionDate,
          produced_qty: producedQty,
          wip_balance_minor: Number(order.wip_balance_minor),
          standard_absorbed_minor: variances.standard_absorbed_minor,
          post_variance: postVariance,
          fg_inventory_account_code: fgAcct,
          wip_account_code: wipAcct,
          variance_account_code: varAcct,
          created_by: actor,
        });
      } catch (err) {
        rethrowDomainError(err);
      }

      const journalBuildInputs = [
        {
          journalInput: plan.completion_journal.journal_input,
          idempotencyKey: `${scopedIdempotencyKey}:pcomp`,
        },
        ...(plan.variance_journal
          ? [{
              journalInput: plan.variance_journal.journal_input,
              idempotencyKey: `${scopedIdempotencyKey}:pvar`,
            }]
          : []),
      ];
      const journalBuilds = await buildJournalStatementsForBusinessBatch(
        env.DB,
        businessId,
        journalBuildInputs
      );
      const compJRes = journalBuilds[0];
      stmts.push(...compJRes.statements);

      let varJournalId: string | null = null;
      if (plan.variance_journal) {
        const varJRes = journalBuilds[1];
        varJournalId = varJRes.journal_id;
        stmts.push(...varJRes.statements);
      }

      // Receive finished goods into inventory_cost_layers + vendor_stock_levels
      try {
        const fgReceipt = await receiveSkuStockForOperation(env.DB, {
          businessId,
          branchId: order.branch_id,
          warehouseId: order.warehouse_id,
          skuId: order.finished_sku_id,
          qty: producedQty,
          unitCostMinor: plan.finished_unit_cost_minor,
          receiptDate: completionDate,
          receiptId: order.id,
          sourceType: 'PRODUCTION_COMPLETION',
          lotOrSerial: cleanText(body.lot_or_serial, 64),
          actorUid: actor,
          nowIso,
        });
        stmts.push(...fgReceipt.persist_statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const varRecId = nextId('pvar');
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO production_cost_variances (
              id, production_order_id, business_id, branch_id, entry_date, period_ym,
              material_price_var_minor, material_usage_var_minor,
              labour_rate_var_minor, labour_efficiency_var_minor,
              overhead_var_minor, total_variance_minor, journal_id,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            varRecId,
            order.id,
            businessId,
            order.branch_id,
            completionDate,
            periodYmFromDate(completionDate),
            variances.material_price_var_minor,
            variances.material_usage_var_minor,
            variances.labour_rate_var_minor,
            variances.labour_efficiency_var_minor,
            variances.overhead_var_minor,
            variances.total_variance_minor,
            varJournalId,
            `${idempotencyKey}:var_rec`,
            actor,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE production_orders
             SET status = 'COMPLETED',
                 produced_qty = ?,
                 scrap_qty = ?,
                 wip_balance_minor = 0,
                 finished_unit_cost_minor = ?,
                 total_variance_minor = ?,
                 completion_journal_id = ?,
                 variance_journal_id = ?,
                 completed_at = ?,
                 completed_by = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            producedQty,
            scrapQty,
            plan.finished_unit_cost_minor,
            variances.total_variance_minor,
            compJRes.journal_id,
            varJournalId,
            nowIso,
            actor,
            nowIso,
            businessId,
            order.id,
            branchId
          )
      );

      const result = {
        ok: true,
        production_order_id: order.id,
        order_no: order.order_no,
        status: 'COMPLETED',
        produced_qty: producedQty,
        finished_goods_value_minor: plan.finished_goods_value_minor,
        finished_unit_cost_minor: plan.finished_unit_cost_minor,
        variances,
        completion_journal_id: compJRes.journal_id,
        variance_journal_id: varJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdempotencyKey, 'production_orders', order.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: order.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'manufacturing.production_order.completed',
        entityType: 'production_order',
        entityId: order.id,
        payload: result,
        createdAt: nowIso,
      });
      return jsonResponse(result);
    });
  },
};
