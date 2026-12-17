import {
  addDaysToIsoDate,
  buildProduceIntakeJournalInput,
  buildProduceSettlementJournalInput,
  buildProduceWastageJournalInput,
  cashAccountForProduceMethod,
  computeBatchCostMinor,
  computeMarketPriceComparison,
  computeWastageLossMinor,
  evaluateBatchFreshness,
  PRODUCE_INVENTORY_ACCOUNT_CODE,
  PRODUCE_PAYABLES_ACCOUNT_CODE,
  PRODUCE_SHRINKAGE_ACCOUNT_CODE,
  resolveEffectiveProduceGrade,
  resolveEffectiveProduceRule,
  resolveEffectiveWastageReason,
} from '../../../src/shared/produce/engine.ts';
import type {
  ProduceFreshnessAlert,
  ProduceGradeRecord,
  ProduceMarketComparisonRecord,
  ProducePaymentMode,
  ProducePolicyRuleKey,
  ProducePolicyRuleRecord,
  ProducePriceChangeRecord,
  ProduceSourcingBatchRecord,
  ProduceSupplierSettlementRecord,
  ProduceVariableItemRecord,
  ProduceWastageEventRecord,
  ProduceWastageReasonRecord,
} from '../../../src/shared/produce/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperation,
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
import type { WorkerModule } from '../registry.ts';

const VALID_RULE_KEYS = new Set<ProducePolicyRuleKey>([
  'DEFAULT_SHELF_LIFE_DAYS',
  'NEAR_EXPIRY_ALERT_DAYS',
  'MOISTURE_LOSS_TOLERANCE_BPS',
  'MIN_SCALE_WEIGHT_GRAMS',
  'SHRINKAGE_ACCOUNT_CODE',
  'NEAR_EXPIRY_MARKDOWN_BPS',
]);

const VALID_PAYMENT_MODES = new Set<ProducePaymentMode>(['CREDIT', 'CASH', 'MPESA', 'BANK']);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

async function ensureProduceCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', '2000', 'payable'],
    ['4110', 'Early-Payment Discounts Received', 'REVENUE', 'CREDIT', '4000', 'other_income'],
    ['5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'core', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureProduceDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existingRule = await db
    .prepare('SELECT id FROM produce_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);

  if (existingRule) return;

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];

  const defaultRules: Array<[string, ProducePolicyRuleKey, number, string | null, string, string]> = [
    ['shelf', 'DEFAULT_SHELF_LIFE_DAYS', 5, null, 'days', 'Default shelf life for perishable produce; verify per crop'],
    ['alert', 'NEAR_EXPIRY_ALERT_DAYS', 2, null, 'days', 'Days before expiry to flag near-expiry markdown'],
    ['moist', 'MOISTURE_LOSS_TOLERANCE_BPS', 300, null, 'bps', 'Default 3.00% moisture evaporation tolerance; verify per commodity'],
    ['min_wt', 'MIN_SCALE_WEIGHT_GRAMS', 20, null, 'grams', 'Minimum stable weight reading for scale capture'],
    ['shrink', 'SHRINKAGE_ACCOUNT_CODE', 5105, '5105', 'account', 'GL expense account for produce wastage and shrinkage'],
    ['markdown', 'NEAR_EXPIRY_MARKDOWN_BPS', 2500, null, 'bps', 'Suggested 25% markdown for near-expiry produce lots'],
  ];

  for (const [suffix, key, valInt, valText, unit, notes] of defaultRules) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO produce_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`pr_${businessId}_${suffix}`, businessId, key, valInt, valText, unit, notes, actorUid, nowIso, nowIso)
    );
  }

  const defaultGrades: Array<[string, string, string, number, number, string]> = [
    ['g1', 'GRADE_1', 'Grade 1 (Select Retail)', 10000, 5, 'Standard retail display grade'],
    ['g2', 'GRADE_2', 'Grade 2 (Value / Quick Move)', 8000, 3, 'Blemish or size variance grade'],
    ['ki', 'KIENYEJI_ORGANIC', 'Kienyeji / Farm Organic', 11500, 5, 'Specialty smallholder/indigenous grade'],
    ['rj', 'PROCESSOR_REJECT', 'Processor / Animal Feed', 4500, 1, 'Salvage grade for juice/processing'],
  ];

  for (const [suffix, code, label, multBps, shelfDays, notes] of defaultGrades) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO produce_grades (
            id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`pg_${businessId}_${suffix}`, businessId, code, label, multBps, shelfDays, notes, actorUid, nowIso, nowIso)
    );
  }

  const defaultReasons: Array<[string, string, string, number]> = [
    ['spoil', 'SPOILAGE', 'Rot & Perishable Spoilage', 0],
    ['moist', 'MOISTURE_LOSS', 'Moisture Evaporation / Dehydration', 1],
    ['trim', 'TRIMMING_SORTING', 'Leaf Trimming & Crate Sorting', 0],
    ['transit', 'TRANSIT_BRUISING', 'Farm-to-Shop Transit Bruising', 0],
    ['exp', 'EXPIRED_SHELF', 'Shelf-Life Expired Write-Off', 0],
  ];

  for (const [suffix, code, label, moist] of defaultReasons) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO produce_wastage_reasons (
            id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
            effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '5105', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(`pwr_${businessId}_${suffix}`, businessId, code, label, moist, actorUid, nowIso, nowIso)
    );
  }

  await runBatches(db, stmts);
}

async function bumpKvRevision(db: Env['DB'], key: 'market:rev' | 'vendor:rev'): Promise<number> {
  const curRow = await db
    .prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
    .bind(key)
    .first<{ v: string }>()
    .catch(() => null);
  const next = (curRow?.v ? Number.parseInt(curRow.v, 10) || 0 : 0) + 1;
  await db
    .prepare('INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
    .bind(key, String(next))
    .run()
    .catch(() => undefined);
  return next;
}

export const produceModule: WorkerModule = {
  name: 'produce',
  register(router) {
    // 1. Bootstrap produce workspace (bounded reads)
    router.get('/api/v2/produce/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      if (resolveConsolidatedOrBranchScope(ctx, undefined) === '__consolidated__') {
        await ensureProduceDefaultsSeeded(env.DB, businessId, actorUid);
      }

      const [
        policiesRes,
        gradesRes,
        reasonsRes,
        itemsRes,
        batchesRes,
        priceChangesRes,
        wastageRes,
        settlementsRes,
        comparisonsRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM produce_policy_rules
           WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')
           ORDER BY rule_key ASC, effective_from DESC
           LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<ProducePolicyRuleRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_grades
           WHERE business_id = ?
           ORDER BY grade_code ASC, effective_from DESC
           LIMIT 40`
        )
          .bind(businessId)
          .all<ProduceGradeRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_wastage_reasons
           WHERE business_id = ?
           ORDER BY reason_code ASC, effective_from DESC
           LIMIT 40`
        )
          .bind(businessId)
          .all<ProduceWastageReasonRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_variable_items
           WHERE business_id = ? AND branch_id = ? AND active = 1
           ORDER BY sku_name ASC
           LIMIT 150`
        )
          .bind(businessId, branchId)
          .all<ProduceVariableItemRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_sourcing_batches
           WHERE business_id = ? AND branch_id = ?
           ORDER BY expiry_date ASC, created_at DESC
           LIMIT 120`
        )
          .bind(businessId, branchId)
          .all<ProduceSourcingBatchRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_price_changes
           WHERE business_id = ? AND branch_id = ?
           ORDER BY effective_date DESC, created_at DESC
           LIMIT 80`
        )
          .bind(businessId, branchId)
          .all<ProducePriceChangeRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_wastage_events
           WHERE business_id = ? AND branch_id = ?
           ORDER BY wastage_date DESC, created_at DESC
           LIMIT 80`
        )
          .bind(businessId, branchId)
          .all<ProduceWastageEventRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_supplier_settlements
           WHERE business_id = ? AND branch_id = ?
           ORDER BY settlement_date DESC, created_at DESC
           LIMIT 60`
        )
          .bind(businessId, branchId)
          .all<ProduceSupplierSettlementRecord>(),
        env.DB.prepare(
          `SELECT * FROM produce_market_comparisons
           WHERE business_id = ? AND branch_id = ?
           ORDER BY recorded_date DESC, created_at DESC
           LIMIT 80`
        )
          .bind(businessId, branchId)
          .all<ProduceMarketComparisonRecord>(),
      ]);

      const policies = policiesRes.results || [];
      const nearExpiryRule = resolveEffectiveProduceRule(policies, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
        as_of_date: asOfDate,
      });
      const markdownRule = resolveEffectiveProduceRule(policies, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'NEAR_EXPIRY_MARKDOWN_BPS',
        as_of_date: asOfDate,
      });
      const nearExpiryDays = nearExpiryRule ? Number(nearExpiryRule.value_int) : 2;
      const markdownBps = markdownRule ? Number(markdownRule.value_int) : 2500;

      const batches = batchesRes.results || [];
      const freshnessAlerts: ProduceFreshnessAlert[] = batches
        .filter((b) => Number(b.remaining_grams || 0) > 0)
        .map((batch) =>
          evaluateBatchFreshness({
            batch,
            as_of_date: asOfDate,
            near_expiry_days: nearExpiryDays,
            near_expiry_markdown_bps: markdownBps,
          })
        );

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        policies,
        grades: gradesRes.results || [],
        wastage_reasons: reasonsRes.results || [],
        variable_items: itemsRes.results || [],
        batches,
        freshness_alerts: freshnessAlerts,
        price_changes: priceChangesRes.results || [],
        wastage_events: wastageRes.results || [],
        settlements: settlementsRes.results || [],
        market_comparisons: comparisonsRes.results || [],
      });
    });

    // 2. Upsert effective-dated produce policy rule
    router.post('/api/v2/produce/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const policyScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      const branchId = policyScope === '__consolidated__' ? '*' : policyScope;
      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existing = await env.DB
          .prepare('SELECT branch_id FROM produce_policy_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedId)
          .first<{ branch_id: string }>();
        if (existing && existing.branch_id !== branchId) {
          throw new GuardError(404, 'PRODUCE_POLICY_NOT_FOUND', 'Produce policy not found in this scope.');
        }
      }
      const idemKey = `${branchId}:produce:policies:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = (cleanText(body.rule_key, 48) || '') as ProducePolicyRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported produce policy rule_key.');
      }

      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const valueInt = cleanInt(body.value_int, 0);
      const valueText = body.value_text ? cleanText(body.value_text, 64) : null;
      const unit = cleanText(body.unit, 24) || 'count';
      const notes = body.notes ? cleanText(body.notes, 240) : null;
      const id = requestedId || nextId('pr');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const responseBody = {
        ok: true,
        policy: {
          id,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          value_text: valueText,
          unit,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          active: 1,
          notes,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO produce_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            value_int = excluded.value_int,
            value_text = excluded.value_text,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          valueText,
          unit,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          notes,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_policy_rules',
          id,
          responseBody,
          nowIso
        ),
      ]);

      return jsonResponse(responseBody);
    });

    // 3. Upsert produce grade (effective-dated)
    router.post('/api/v2/produce/grades', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      if (resolveConsolidatedOrBranchScope(ctx, undefined) !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Produce grade configuration requires consolidated business scope.');
      }
      const idemKey = `*:produce:grades:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const gradeCode = (cleanText(body.grade_code, 32) || '').toUpperCase().replace(/\s+/g, '_');
      const label = cleanText(body.label, 80) || '';
      if (!gradeCode || !label) {
        throw new GuardError(400, 'INVALID_GRADE', 'grade_code and label are required.');
      }

      const multiplierBps = Math.max(100, Math.min(50000, cleanInt(body.price_multiplier_bps, 10000)));
      const shelfLifeDays = Math.max(1, Math.min(365, cleanInt(body.shelf_life_days, 5)));
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const id = cleanText(body.id, 64) || nextId('pg');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const responseBody = {
        ok: true,
        grade: {
          id,
          business_id: businessId,
          grade_code: gradeCode,
          label,
          price_multiplier_bps: multiplierBps,
          shelf_life_days: shelfLifeDays,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          active: 1,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO produce_grades (
            id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            label = excluded.label,
            price_multiplier_bps = excluded.price_multiplier_bps,
            shelf_life_days = excluded.shelf_life_days,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          gradeCode,
          label,
          multiplierBps,
          shelfLifeDays,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          body.notes ? cleanText(body.notes, 200) : null,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_grades',
          id,
          responseBody,
          nowIso
        ),
      ]);

      return jsonResponse(responseBody);
    });

    // 4. Configure variable-weight item (per-kg price, tare grams, shelf-life, grade)
    router.post('/api/v2/produce/variable-items', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = `${branchId}:produce:variable-items:${requireIdempotencyKey(request, body)}`;
      const skuId = cleanText(body.sku_id, 64) || '';
      const skuName = cleanText(body.sku_name, 120) || '';
      if (!skuId || !skuName) {
        throw new GuardError(400, 'INVALID_SKU', 'sku_id and sku_name are required.');
      }
      const existingVariableItem = await env.DB.prepare(
        'SELECT branch_id FROM produce_variable_items WHERE business_id = ? AND sku_id = ? LIMIT 1'
      ).bind(businessId, skuId).first<{ branch_id: string }>();
      if (existingVariableItem && existingVariableItem.branch_id !== branchId) {
        throw new GuardError(404, 'PRODUCE_RESOURCE_NOT_FOUND', 'The requested SKU is not available in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const pricePerKgMinor = Math.max(0, cleanInt(body.price_per_kg_minor, 0));
      const costPerKgMinor = Math.max(0, cleanInt(body.cost_per_kg_minor, 0));
      const tareGrams = Math.max(0, cleanInt(body.tare_grams, 0));
      const defaultGradeCode = cleanText(body.default_grade_code, 32) || 'GRADE_1';
      const defaultShelfLifeDays = Math.max(1, Math.min(365, cleanInt(body.default_shelf_life_days, 5)));
      const nearExpiryDays = Math.max(0, Math.min(30, cleanInt(body.near_expiry_days, 2)));
      const pluCode = body.plu_code ? cleanText(body.plu_code, 24) : null;
      const prefix = cleanText(body.scale_barcode_prefix, 8) || '21';
      const originRegion = body.origin_region ? cleanText(body.origin_region, 80) : null;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO produce_variable_items (
            business_id, sku_id, branch_id, sku_name, price_per_kg_minor, cost_per_kg_minor,
            tare_grams, default_grade_code, default_shelf_life_days, near_expiry_days,
            plu_code, scale_barcode_prefix, origin_region, active, updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id, sku_id) DO UPDATE SET
            branch_id = excluded.branch_id,
            sku_name = excluded.sku_name,
            price_per_kg_minor = excluded.price_per_kg_minor,
            cost_per_kg_minor = excluded.cost_per_kg_minor,
            tare_grams = excluded.tare_grams,
            default_grade_code = excluded.default_grade_code,
            default_shelf_life_days = excluded.default_shelf_life_days,
            near_expiry_days = excluded.near_expiry_days,
            plu_code = excluded.plu_code,
            scale_barcode_prefix = excluded.scale_barcode_prefix,
            origin_region = excluded.origin_region,
            active = 1,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          skuId,
          branchId,
          skuName,
          pricePerKgMinor,
          costPerKgMinor,
          tareGrams,
          defaultGradeCode,
          defaultShelfLifeDays,
          nearExpiryDays,
          pluCode,
          prefix,
          originRegion,
          actorUid,
          nowIso
        ),
      ];

      // Sync price/kg into vendor_skus if SKU exists in vendor catalog
      const existingSku = await env.DB.prepare(
        'SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, skuId)
        .first<{ id: string }>()
        .catch(() => null);

      if (existingSku) {
        stmts.push(
          env.DB.prepare(
            `UPDATE vendor_skus
             SET unit = 'kg', sell_price_minor = ?, cost_price_minor = CASE WHEN ? > 0 THEN ? ELSE cost_price_minor END,
                 rev = rev + 1, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(pricePerKgMinor, costPerKgMinor, costPerKgMinor, nowIso, businessId, skuId)
        );
      }

      const item: ProduceVariableItemRecord = {
        business_id: businessId,
        sku_id: skuId,
        branch_id: branchId,
        sku_name: skuName,
        price_per_kg_minor: pricePerKgMinor,
        cost_per_kg_minor: costPerKgMinor,
        tare_grams: tareGrams,
        default_grade_code: defaultGradeCode,
        default_shelf_life_days: defaultShelfLifeDays,
        near_expiry_days: nearExpiryDays,
        plu_code: pluCode,
        scale_barcode_prefix: prefix,
        origin_region: originRegion,
        active: 1,
        updated_by: actorUid,
        updated_at: nowIso,
      };

      const responseBody = { ok: true, item };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_variable_items',
          skuId,
          responseBody,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(responseBody);
    });

    // 5. Farm-to-shop sourcing batch intake (with balanced journal + stock valuation sync)
    router.get('/api/v2/produce/batches', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const res = await env.DB.prepare(
        `SELECT * FROM produce_sourcing_batches
         WHERE business_id = ? AND branch_id = ?
         ORDER BY expiry_date ASC, created_at DESC
         LIMIT 120`
      )
        .bind(businessId, branchId)
        .all<ProduceSourcingBatchRecord>();
      return jsonResponse({ ok: true, business_id: businessId, batches: res.results || [] });
    });

    router.post('/api/v2/produce/batches', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const idemKey = `${branchId}:produce:batches:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);
      const defaultSeed =
        resolveConsolidatedOrBranchScope(ctx, undefined) === '__consolidated__'
          ? ensureProduceDefaultsSeeded(env.DB, businessId, actorUid)
          : Promise.resolve();
      await Promise.all([defaultSeed, ensureProduceCoaAccounts(env.DB, businessId)]);

      const skuId = cleanText(body.sku_id, 64) || '';
      const itemName = cleanText(body.item_name, 120) || '';
      const farmerName = cleanText(body.farmer_or_farm_name, 120) || '';
      const originCounty = cleanText(body.origin_county, 64) || '';
      if (!skuId || !itemName || !farmerName || !originCounty) {
        throw new GuardError(
          400,
          'MISSING_SOURCING_FIELDS',
          'sku_id, item_name, farmer_or_farm_name, and origin_county are required.'
        );
      }
      const existingVariableItem = await env.DB.prepare(
        'SELECT branch_id FROM produce_variable_items WHERE business_id = ? AND sku_id = ? LIMIT 1'
      ).bind(businessId, skuId).first<{ branch_id: string }>();
      if (existingVariableItem && existingVariableItem.branch_id !== branchId) {
        throw new GuardError(404, 'PRODUCE_RESOURCE_NOT_FOUND', 'The requested SKU is not available in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const intakeDate = cleanIsoDate(body.intake_date, todayIsoDate());
      const harvestDate = cleanIsoDate(body.harvest_date, intakeDate);
      const gradeCode = (cleanText(body.grade_code, 32) || 'GRADE_1').toUpperCase();
      const paymentMode = ((cleanText(body.payment_mode, 16) || 'CREDIT').toUpperCase()) as ProducePaymentMode;
      if (!VALID_PAYMENT_MODES.has(paymentMode)) {
        throw new GuardError(400, 'INVALID_PAYMENT_MODE', 'payment_mode must be CREDIT, CASH, MPESA, or BANK.');
      }

      const grossGrams = Math.max(0, cleanInt(body.gross_weight_grams, 0));
      const tareGrams = Math.max(0, cleanInt(body.tare_grams, 0));
      const netGrams =
        body.net_weight_grams !== undefined
          ? Math.max(0, cleanInt(body.net_weight_grams, 0))
          : Math.max(0, grossGrams - tareGrams);
      if (netGrams <= 0) {
        throw new GuardError(400, 'INVALID_WEIGHT', 'Net weight must be greater than zero grams.');
      }

      const costPerKgMinor = Math.max(0, cleanInt(body.cost_per_kg_minor, 0));
      const transportCostMinor = Math.max(0, cleanInt(body.transport_cost_minor, 0));
      const costBreakdown = computeBatchCostMinor({
        netWeightGrams: netGrams,
        costPerKgMinor,
        transportCostMinor,
      });

      const [policiesRes, gradesRes, skuRow, varItemRow] = await Promise.all([
        env.DB.prepare('SELECT * FROM produce_policy_rules WHERE business_id = ? LIMIT 40')
          .bind(businessId)
          .all<ProducePolicyRuleRecord>(),
        env.DB.prepare('SELECT * FROM produce_grades WHERE business_id = ? LIMIT 40')
          .bind(businessId)
          .all<ProduceGradeRecord>(),
        env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, skuId)
          .first<{ id: string }>()
          .catch(() => null),
        env.DB.prepare(
          'SELECT default_shelf_life_days, near_expiry_days FROM produce_variable_items WHERE business_id = ? AND sku_id = ? LIMIT 1'
        )
          .bind(businessId, skuId)
          .first<{ default_shelf_life_days: number; near_expiry_days: number }>()
          .catch(() => null),
      ]);

      const policies = policiesRes.results || [];
      const grades = gradesRes.results || [];
      const effectiveGrade = resolveEffectiveProduceGrade(grades, {
        business_id: businessId,
        grade_code: gradeCode,
        as_of_date: intakeDate,
      });
      const defaultShelfRule = resolveEffectiveProduceRule(policies, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'DEFAULT_SHELF_LIFE_DAYS',
        as_of_date: intakeDate,
      });
      const nearAlertRule = resolveEffectiveProduceRule(policies, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
        as_of_date: intakeDate,
      });

      const shelfLifeDays = Math.max(
        1,
        cleanInt(
          body.shelf_life_days,
          varItemRow?.default_shelf_life_days ||
            effectiveGrade?.shelf_life_days ||
            defaultShelfRule?.value_int ||
            5
        )
      );
      const nearExpiryDays =
        varItemRow?.near_expiry_days ?? (nearAlertRule ? Number(nearAlertRule.value_int) : 2);
      const expiryDate = cleanIsoDate(body.expiry_date, addDaysToIsoDate(harvestDate, shelfLifeDays));

      const batchId = nextId('pbatch');
      const batchNo = cleanText(body.batch_no, 40) || `PRB-${intakeDate.replace(/-/g, '')}-${batchId.slice(-4).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId);

      const freshness = evaluateBatchFreshness({
        batch: {
          id: batchId,
          batch_no: batchNo,
          sku_id: skuId,
          item_name: itemName,
          grade_code: gradeCode,
          remaining_grams: netGrams,
          harvest_date: harvestDate,
          expiry_date: expiryDate,
        },
        as_of_date: intakeDate,
        near_expiry_days: nearExpiryDays,
      });

      const isCredit = paymentMode === 'CREDIT';
      const settledMinor = isCredit ? 0 : costBreakdown.totalCostMinor;
      const balanceMinor = isCredit ? costBreakdown.totalCostMinor : 0;
      const settlementStatus = isCredit && balanceMinor > 0 ? 'UNPAID' : 'SETTLED';

      const stmts: D1Statement[] = [];
      let intakeJournalId: string | null = null;

      if (costBreakdown.totalCostMinor > 0) {
        const jInput = buildProduceIntakeJournalInput({
          businessId,
          legalEntityId,
          branchId,
          entryDate: intakeDate,
          batchId,
          batchNo,
          itemName,
          farmerName,
          totalCostMinor: costBreakdown.totalCostMinor,
          paymentMode,
          createdBy: actorUid,
        });
        try {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `produce_intake:${idemKey}`
          );
          intakeJournalId = posted.journal_id;
          stmts.push(...posted.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      if (skuRow) {
        const netKg = Math.round((netGrams / 1000) * 1000) / 1000;
        const recv = await receiveSkuStockForOperation(env.DB, {
          businessId,
          branchId,
          warehouseId,
          skuId,
          qty: netKg,
          unitCostMinor: costBreakdown.effectiveLandedCostPerKgMinor,
          receiptDate: intakeDate,
          receiptId: batchId,
          sourceType: 'PRODUCE_INTAKE',
          lotOrSerial: batchNo,
          actorUid,
          nowIso,
        });
        stmts.push(...recv.persist_statements);
      }

      const batchRecord: ProduceSourcingBatchRecord = {
        id: batchId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        batch_no: batchNo,
        sku_id: skuId,
        item_name: itemName,
        grade_code: gradeCode,
        supplier_id: body.supplier_id ? cleanText(body.supplier_id, 64) : null,
        farmer_or_farm_name: farmerName,
        origin_county: originCounty,
        origin_town: body.origin_town ? cleanText(body.origin_town, 64) : null,
        market_source: body.market_source ? cleanText(body.market_source, 80) : null,
        harvest_date: harvestDate,
        intake_date: intakeDate,
        shelf_life_days: shelfLifeDays,
        expiry_date: expiryDate,
        gross_weight_grams: grossGrams || netGrams + tareGrams,
        tare_grams: tareGrams,
        net_weight_grams: netGrams,
        remaining_grams: netGrams,
        cost_per_kg_minor: costPerKgMinor,
        transport_cost_minor: transportCostMinor,
        total_cost_minor: costBreakdown.totalCostMinor,
        payment_mode: paymentMode,
        settled_minor: settledMinor,
        balance_minor: balanceMinor,
        settlement_status: settlementStatus,
        freshness_status: freshness.freshness_status,
        intake_journal_id: intakeJournalId,
        notes: body.notes ? cleanText(body.notes, 240) : null,
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO produce_sourcing_batches (
            id, business_id, branch_id, warehouse_id, batch_no, sku_id, item_name, grade_code,
            supplier_id, farmer_or_farm_name, origin_county, origin_town, market_source,
            harvest_date, intake_date, shelf_life_days, expiry_date,
            gross_weight_grams, tare_grams, net_weight_grams, remaining_grams,
            cost_per_kg_minor, transport_cost_minor, total_cost_minor, payment_mode,
            settled_minor, balance_minor, settlement_status, freshness_status,
            intake_journal_id, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          batchRecord.id,
          batchRecord.business_id,
          batchRecord.branch_id,
          batchRecord.warehouse_id,
          batchRecord.batch_no,
          batchRecord.sku_id,
          batchRecord.item_name,
          batchRecord.grade_code,
          batchRecord.supplier_id,
          batchRecord.farmer_or_farm_name,
          batchRecord.origin_county,
          batchRecord.origin_town,
          batchRecord.market_source,
          batchRecord.harvest_date,
          batchRecord.intake_date,
          batchRecord.shelf_life_days,
          batchRecord.expiry_date,
          batchRecord.gross_weight_grams,
          batchRecord.tare_grams,
          batchRecord.net_weight_grams,
          batchRecord.remaining_grams,
          batchRecord.cost_per_kg_minor,
          batchRecord.transport_cost_minor,
          batchRecord.total_cost_minor,
          batchRecord.payment_mode,
          batchRecord.settled_minor,
          batchRecord.balance_minor,
          batchRecord.settlement_status,
          batchRecord.freshness_status,
          batchRecord.intake_journal_id,
          batchRecord.notes,
          batchRecord.idempotency_key,
          batchRecord.created_by,
          batchRecord.created_at,
          batchRecord.updated_at
        )
      );

      const responseBody = { ok: true, batch: batchRecord, intake_journal_id: intakeJournalId };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_sourcing_batches',
          batchId,
          responseBody,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(responseBody);
    });

    // 6. Daily quick repricing (batch update produce_variable_items, vendor_skus, vendor_listings)
    router.post('/api/v2/produce/reprice', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = `${branchId}:produce:reprice:${requireIdempotencyKey(request, body)}`;
      const rawChanges = Array.isArray(body.changes) ? body.changes : [];
      if (rawChanges.length === 0 || rawChanges.length > 50) {
        throw new GuardError(400, 'INVALID_REPRICE_BATCH', 'Provide between 1 and 50 price changes per request.');
      }

      const effectiveDate = cleanIsoDate(body.effective_date, todayIsoDate());
      const defaultReason = cleanText(body.reason, 160) || 'Daily market price adjustment';
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const skuIds = Array.from(
        new Set(
          rawChanges
            .map((c) => cleanText((c as Record<string, unknown>).sku_id, 64))
            .filter((v): v is string => Boolean(v))
        )
      );
      if (skuIds.length === 0) {
        throw new GuardError(400, 'MISSING_SKU_IDS', 'Each price change requires a valid sku_id.');
      }

      const placeholders = skuIds.map(() => '?').join(', ');
      const variableScopes = await env.DB.prepare(
        `SELECT sku_id, branch_id FROM produce_variable_items WHERE business_id = ? AND sku_id IN (${placeholders}) LIMIT 50`
      ).bind(businessId, ...skuIds).all<{ sku_id: string; branch_id: string }>();
      if ((variableScopes.results || []).some((row) => row.branch_id !== branchId)) {
        throw new GuardError(404, 'PRODUCE_RESOURCE_NOT_FOUND', 'One or more SKUs are not available in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      const [varItemsRes, vendorSkusRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM produce_variable_items WHERE business_id = ? AND branch_id = ? AND sku_id IN (${placeholders}) LIMIT 50`
        )
          .bind(businessId, branchId, ...skuIds)
          .all<ProduceVariableItemRecord>(),
        env.DB.prepare(
          `SELECT id, name, sell_price_minor FROM vendor_skus WHERE business_id = ? AND id IN (${placeholders}) LIMIT 50`
        )
          .bind(businessId, ...skuIds)
          .all<{ id: string; name: string; sell_price_minor: number }>(),
      ]);

      const varMap = new Map((varItemsRes.results || []).map((v) => [v.sku_id, v]));
      const skuMap = new Map((vendorSkusRes.results || []).map((s) => [s.id, s]));

      const stmts: D1Statement[] = [];
      const recorded: ProducePriceChangeRecord[] = [];
      let syncedListings = 0;

      for (let idx = 0; idx < rawChanges.length; idx += 1) {
        const entry = rawChanges[idx] as Record<string, unknown>;
        const skuId = cleanText(entry.sku_id, 64);
        if (!skuId) continue;

        const existingVar = varMap.get(skuId);
        const existingSku = skuMap.get(skuId);
        const itemName =
          cleanText(entry.item_name, 120) || existingVar?.sku_name || existingSku?.name || skuId;
        const oldPrice = existingVar
          ? Number(existingVar.price_per_kg_minor)
          : Number(existingSku?.sell_price_minor || 0);
        const newPrice = Math.max(0, cleanInt(entry.new_price_per_kg_minor, 0));
        const gradeCode = cleanText(entry.grade_code, 32) || existingVar?.default_grade_code || 'GRADE_1';
        const reason = cleanText(entry.reason, 160) || defaultReason;
        const syncListing = entry.sync_to_listing === false ? 0 : 1;

        const changeId = nextId('prc');
        const changeRow: ProducePriceChangeRecord = {
          id: changeId,
          business_id: businessId,
          branch_id: branchId,
          sku_id: skuId,
          item_name: itemName,
          grade_code: gradeCode,
          effective_date: effectiveDate,
          old_price_per_kg_minor: oldPrice,
          new_price_per_kg_minor: newPrice,
          reason,
          sync_to_listing: syncListing,
          changed_by: actorUid,
          idempotency_key: `${idemKey}:${idx}`,
          created_at: nowIso,
        };
        recorded.push(changeRow);

        stmts.push(
          env.DB.prepare(
            `INSERT INTO produce_price_changes (
              id, business_id, branch_id, sku_id, item_name, grade_code, effective_date,
              old_price_per_kg_minor, new_price_per_kg_minor, reason, sync_to_listing,
              changed_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            changeRow.id,
            changeRow.business_id,
            changeRow.branch_id,
            changeRow.sku_id,
            changeRow.item_name,
            changeRow.grade_code,
            changeRow.effective_date,
            changeRow.old_price_per_kg_minor,
            changeRow.new_price_per_kg_minor,
            changeRow.reason,
            changeRow.sync_to_listing,
            changeRow.changed_by,
            changeRow.idempotency_key,
            changeRow.created_at
          )
        );

        stmts.push(
          env.DB.prepare(
            `INSERT INTO produce_variable_items (
              business_id, sku_id, branch_id, sku_name, price_per_kg_minor, cost_per_kg_minor,
              tare_grams, default_grade_code, default_shelf_life_days, near_expiry_days,
              active, updated_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, 5, 2, 1, ?, ?)
            ON CONFLICT(business_id, sku_id) DO UPDATE SET
              price_per_kg_minor = excluded.price_per_kg_minor,
              default_grade_code = excluded.default_grade_code,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          ).bind(businessId, skuId, branchId, itemName, newPrice, gradeCode, actorUid, nowIso)
        );

        if (existingSku) {
          stmts.push(
            env.DB.prepare(
              `UPDATE vendor_skus
               SET sell_price_minor = ?, rev = rev + 1, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(newPrice, nowIso, businessId, skuId)
          );
          if (syncListing) {
            syncedListings += 1;
            const listingId = `${businessId}:${skuId}`;
            stmts.push(
              env.DB.prepare(
                `UPDATE vendor_listings SET price = ?, updated = ? WHERE vendor_uid = ? AND id = ?`
              ).bind(Math.round(newPrice) / 100, nowIso, businessId, listingId)
            );
          }
        }
      }

      const responseBody = {
        ok: true,
        effective_date: effectiveDate,
        updated_count: recorded.length,
        synced_listings: syncedListings,
        changes: recorded,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_price_changes',
          recorded[0]?.id || effectiveDate,
          responseBody,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      if (syncedListings > 0) {
        await bumpKvRevision(env.DB, 'vendor:rev');
      }
      return jsonResponse(responseBody);
    });

    // 7. Wastage & shrinkage capture (posts to account 5105)
    router.post('/api/v2/produce/wastage', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const idemKey = `${branchId}:produce:wastage:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);
      await Promise.all([
        ensureProduceDefaultsSeeded(env.DB, businessId, actorUid),
        ensureProduceCoaAccounts(env.DB, businessId),
      ]);

      const wastageDate = cleanIsoDate(body.wastage_date, todayIsoDate());
      const reasonCode = (cleanText(body.reason_code, 48) || 'SPOILAGE').toUpperCase();
      const batchId = body.batch_id ? cleanText(body.batch_id, 64) : null;
      const weightGrams = Math.max(0, cleanInt(body.weight_grams, 0));
      if (weightGrams <= 0) {
        throw new GuardError(400, 'INVALID_WASTAGE_WEIGHT', 'weight_grams must be positive.');
      }

      const [reasonsRes, policiesRes, batchRow] = await Promise.all([
        env.DB.prepare('SELECT * FROM produce_wastage_reasons WHERE business_id = ? LIMIT 40')
          .bind(businessId)
          .all<ProduceWastageReasonRecord>(),
        env.DB.prepare('SELECT * FROM produce_policy_rules WHERE business_id = ? LIMIT 40')
          .bind(businessId)
          .all<ProducePolicyRuleRecord>(),
        batchId
          ? env.DB.prepare(
              'SELECT * FROM produce_sourcing_batches WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
            )
              .bind(businessId, batchId, branchId)
              .first<ProduceSourcingBatchRecord>()
          : Promise.resolve(null),
      ]);

      if (batchId && !batchRow) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Produce sourcing batch not found.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const skuId = batchRow ? batchRow.sku_id : cleanText(body.sku_id, 64);
      const itemName = batchRow ? batchRow.item_name : cleanText(body.item_name, 120);
      if (!skuId || !itemName) {
        throw new GuardError(400, 'MISSING_SKU', 'Provide batch_id or sku_id and item_name.');
      }

      if (batchRow && Number(batchRow.remaining_grams) < weightGrams) {
        throw new GuardError(
          400,
          'INSUFFICIENT_BATCH_WEIGHT',
          `Batch ${batchRow.batch_no} only has ${batchRow.remaining_grams}g remaining.`
        );
      }

      const effectiveReason = resolveEffectiveWastageReason(reasonsRes.results || [], {
        business_id: businessId,
        reason_code: reasonCode,
        as_of_date: wastageDate,
      });
      const shrinkPolicy = resolveEffectiveProduceRule(policiesRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'SHRINKAGE_ACCOUNT_CODE',
        as_of_date: wastageDate,
      });

      const shrinkageAccount =
        effectiveReason?.shrinkage_account_code ||
        shrinkPolicy?.value_text ||
        PRODUCE_SHRINKAGE_ACCOUNT_CODE;

      let unitCostPerKgMinor = cleanInt(body.unit_cost_per_kg_minor, 0);
      if (unitCostPerKgMinor <= 0 && batchRow) {
        unitCostPerKgMinor =
          Number(batchRow.net_weight_grams) > 0
            ? Math.round((Number(batchRow.total_cost_minor) * 1000) / Number(batchRow.net_weight_grams))
            : Number(batchRow.cost_per_kg_minor);
      }
      if (unitCostPerKgMinor <= 0) {
        const varRow = await env.DB.prepare(
          'SELECT cost_per_kg_minor FROM produce_variable_items WHERE business_id = ? AND sku_id = ? LIMIT 1'
        )
          .bind(businessId, skuId)
          .first<{ cost_per_kg_minor: number }>()
          .catch(() => null);
        unitCostPerKgMinor = Number(varRow?.cost_per_kg_minor || 0);
      }

      const lossValueMinor = computeWastageLossMinor({
        weightGrams,
        unitCostPerKgMinor,
      });
      const wastageId = nextId('pwst');
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId);

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      if (lossValueMinor > 0) {
        const jInput = buildProduceWastageJournalInput({
          businessId,
          legalEntityId,
          branchId,
          entryDate: wastageDate,
          wastageId,
          itemName,
          reasonCode,
          lossValueMinor,
          shrinkageAccountCode: shrinkageAccount,
          inventoryAccountCode: PRODUCE_INVENTORY_ACCOUNT_CODE,
          createdBy: actorUid,
        });
        try {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `produce_wastage:${idemKey}`
          );
          journalId = posted.journal_id;
          stmts.push(...posted.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      if (batchRow) {
        const nextRemaining = Math.max(0, Number(batchRow.remaining_grams) - weightGrams);
        const nearRule = resolveEffectiveProduceRule(policiesRes.results || [], {
          business_id: businessId,
          branch_id: branchId,
          rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
          as_of_date: wastageDate,
        });
        const nextFreshness = evaluateBatchFreshness({
          batch: {
            ...batchRow,
            remaining_grams: nextRemaining,
          },
          as_of_date: wastageDate,
          near_expiry_days: nearRule ? Number(nearRule.value_int) : 2,
        }).freshness_status;

        stmts.push(
          env.DB.prepare(
            `UPDATE produce_sourcing_batches
             SET remaining_grams = ?, freshness_status = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(nextRemaining, nextFreshness, nowIso, businessId, batchRow.id)
        );
      }

      // Sync stock relief to vendor_stock_levels/cost layers if SKU has valuation stock
      const stockRow = await env.DB.prepare(
        `SELECT qty FROM vendor_stock_levels
         WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(businessId, skuId, branchId, warehouseId)
        .first<{ qty: number }>()
        .catch(() => null);

      const wastageKg = Math.round((weightGrams / 1000) * 1000) / 1000;
      if (stockRow && Number(stockRow.qty || 0) >= wastageKg && wastageKg > 0) {
        try {
          const issued = await issueSkuStockForOperation(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId,
            qty: wastageKg,
            issueDate: wastageDate,
            issueId: wastageId,
            lotOrSerial: batchRow?.batch_no || null,
            actorUid,
            nowIso,
          });
          stmts.push(...issued.persist_statements);
        } catch {
          // Non-fatal if valuation layers differ from batch tracking
        }
      }

      const wastageRecord: ProduceWastageEventRecord = {
        id: wastageId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        batch_id: batchId,
        sku_id: skuId,
        item_name: itemName,
        reason_code: reasonCode,
        wastage_date: wastageDate,
        weight_grams: weightGrams,
        unit_cost_per_kg_minor: unitCostPerKgMinor,
        loss_value_minor: lossValueMinor,
        shrinkage_account_code: shrinkageAccount,
        inventory_account_code: PRODUCE_INVENTORY_ACCOUNT_CODE,
        journal_id: journalId,
        notes: body.notes ? cleanText(body.notes, 240) : null,
        idempotency_key: idemKey,
        recorded_by: actorUid,
        created_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO produce_wastage_events (
            id, business_id, branch_id, warehouse_id, batch_id, sku_id, item_name,
            reason_code, wastage_date, weight_grams, unit_cost_per_kg_minor, loss_value_minor,
            shrinkage_account_code, inventory_account_code, journal_id, notes,
            idempotency_key, recorded_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          wastageRecord.id,
          wastageRecord.business_id,
          wastageRecord.branch_id,
          wastageRecord.warehouse_id,
          wastageRecord.batch_id,
          wastageRecord.sku_id,
          wastageRecord.item_name,
          wastageRecord.reason_code,
          wastageRecord.wastage_date,
          wastageRecord.weight_grams,
          wastageRecord.unit_cost_per_kg_minor,
          wastageRecord.loss_value_minor,
          wastageRecord.shrinkage_account_code,
          wastageRecord.inventory_account_code,
          wastageRecord.journal_id,
          wastageRecord.notes,
          wastageRecord.idempotency_key,
          wastageRecord.recorded_by,
          wastageRecord.created_at
        )
      );

      const responseBody = {
        ok: true,
        wastage: wastageRecord,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_wastage_events',
          wastageId,
          responseBody,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(responseBody);
    });

    // 8. Supplier settlement for produce sourcing batches
    router.post('/api/v2/produce/settlements', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.approve');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = `${branchId}:produce:settlements:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const farmerName = cleanText(body.farmer_or_farm_name, 120) || '';
      const settlementDate = cleanIsoDate(body.settlement_date, todayIsoDate());
      const paymentMethodRaw = (cleanText(body.payment_method, 16) || 'mpesa').toLowerCase();
      if (paymentMethodRaw !== 'cash' && paymentMethodRaw !== 'mpesa' && paymentMethodRaw !== 'bank') {
        throw new GuardError(400, 'INVALID_PAYMENT_METHOD', 'payment_method must be cash, mpesa, or bank.');
      }
      const paymentMethod = paymentMethodRaw;

      const rawAllocations = Array.isArray(body.allocations) ? body.allocations : [];
      if (rawAllocations.length === 0 || rawAllocations.length > 50) {
        throw new GuardError(400, 'INVALID_ALLOCATIONS', 'Select between 1 and 50 batches to settle.');
      }

      const batchIds = Array.from(
        new Set(
          rawAllocations
            .map((a) => cleanText((a as Record<string, unknown>).batch_id, 64))
            .filter((v): v is string => Boolean(v))
        )
      );
      if (batchIds.length === 0) {
        throw new GuardError(400, 'MISSING_BATCH_IDS', 'allocations must include valid batch_id values.');
      }

      const placeholders = batchIds.map(() => '?').join(', ');
      const batchesRes = await env.DB.prepare(
        `SELECT * FROM produce_sourcing_batches WHERE business_id = ? AND branch_id = ? AND id IN (${placeholders}) LIMIT 50`
      )
        .bind(businessId, branchId, ...batchIds)
        .all<ProduceSourcingBatchRecord>();

      const batchMap = new Map((batchesRes.results || []).map((b) => [b.id, b]));
      if (batchMap.size !== batchIds.length) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'One or more produce batches are not available in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      await ensureProduceCoaAccounts(env.DB, businessId);
      const allocations: Array<{ batch: ProduceSourcingBatchRecord; amountMinor: number }> = [];
      let grossAmountMinor = 0;

      for (const rawAlloc of rawAllocations) {
        const rec = rawAlloc as Record<string, unknown>;
        const bId = cleanText(rec.batch_id, 64) || '';
        const batch = batchMap.get(bId);
        if (!batch) {
          throw new GuardError(404, 'BATCH_NOT_FOUND', `Produce batch ${bId} not found.`);
        }
        const reqAmt =
          rec.amount_minor !== undefined ? Math.max(0, cleanInt(rec.amount_minor, 0)) : Number(batch.balance_minor);
        if (reqAmt <= 0) continue;
        if (reqAmt > Number(batch.balance_minor)) {
          throw new GuardError(
            400,
            'OVER_SETTLEMENT',
            `Allocation for ${batch.batch_no} exceeds remaining balance (${batch.balance_minor}).`
          );
        }
        allocations.push({ batch, amountMinor: reqAmt });
        grossAmountMinor += reqAmt;
      }

      if (grossAmountMinor <= 0) {
        throw new GuardError(400, 'ZERO_SETTLEMENT', 'Total settlement amount must be positive.');
      }

      const deductionMinor = Math.max(0, Math.min(grossAmountMinor, cleanInt(body.deduction_minor, 0)));
      const netPaidMinor = grossAmountMinor - deductionMinor;
      const settlementId = nextId('pset');
      const settlementNo =
        cleanText(body.settlement_no, 40) ||
        `PSET-${settlementDate.replace(/-/g, '')}-${settlementId.slice(-4).toUpperCase()}`;
      const effectiveFarmerName = farmerName || allocations[0].batch.farmer_or_farm_name;
      const supplierId = body.supplier_id
        ? cleanText(body.supplier_id, 64)
        : allocations[0].batch.supplier_id;
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId);

      const jInput = buildProduceSettlementJournalInput({
        businessId,
        legalEntityId,
        branchId,
        entryDate: settlementDate,
        settlementId,
        settlementNo,
        farmerName: effectiveFarmerName,
        paymentMethod,
        grossAmountMinor,
        deductionMinor,
        createdBy: actorUid,
      });

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;
      try {
        const posted = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `produce_settlement:${idemKey}`
        );
        journalId = posted.journal_id;
        stmts.push(...posted.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      for (const alloc of allocations) {
        const nextSettled = Number(alloc.batch.settled_minor) + alloc.amountMinor;
        const nextBalance = Math.max(0, Number(alloc.batch.balance_minor) - alloc.amountMinor);
        const nextStatus = nextBalance === 0 ? 'SETTLED' : 'PARTIAL';

        stmts.push(
          env.DB.prepare(
            `UPDATE produce_sourcing_batches
             SET settled_minor = ?, balance_minor = ?, settlement_status = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(nextSettled, nextBalance, nextStatus, nowIso, businessId, alloc.batch.id)
        );
        stmts.push(
          env.DB.prepare(
            `INSERT INTO produce_settlement_allocations (
              id, business_id, settlement_id, batch_id, allocated_minor
            ) VALUES (?, ?, ?, ?, ?)`
          ).bind(nextId('psalloc'), businessId, settlementId, alloc.batch.id, alloc.amountMinor)
        );
      }

      const settlementRecord: ProduceSupplierSettlementRecord = {
        id: settlementId,
        business_id: businessId,
        branch_id: branchId,
        settlement_no: settlementNo,
        supplier_id: supplierId || null,
        farmer_or_farm_name: effectiveFarmerName,
        settlement_date: settlementDate,
        payment_method: paymentMethod,
        payment_reference: body.payment_reference ? cleanText(body.payment_reference, 80) : null,
        cash_account_code: cashAccountForProduceMethod(paymentMethod),
        payable_account_code: PRODUCE_PAYABLES_ACCOUNT_CODE,
        gross_amount_minor: grossAmountMinor,
        deduction_minor: deductionMinor,
        net_paid_minor: netPaidMinor,
        batch_ids_json: JSON.stringify(allocations.map((a) => a.batch.id)),
        journal_id: journalId,
        notes: body.notes ? cleanText(body.notes, 240) : null,
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO produce_supplier_settlements (
            id, business_id, branch_id, settlement_no, supplier_id, farmer_or_farm_name,
            settlement_date, payment_method, payment_reference, cash_account_code, payable_account_code,
            gross_amount_minor, deduction_minor, net_paid_minor, batch_ids_json, journal_id,
            notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          settlementRecord.id,
          settlementRecord.business_id,
          settlementRecord.branch_id,
          settlementRecord.settlement_no,
          settlementRecord.supplier_id,
          settlementRecord.farmer_or_farm_name,
          settlementRecord.settlement_date,
          settlementRecord.payment_method,
          settlementRecord.payment_reference,
          settlementRecord.cash_account_code,
          settlementRecord.payable_account_code,
          settlementRecord.gross_amount_minor,
          settlementRecord.deduction_minor,
          settlementRecord.net_paid_minor,
          settlementRecord.batch_ids_json,
          settlementRecord.journal_id,
          settlementRecord.notes,
          settlementRecord.idempotency_key,
          settlementRecord.created_by,
          settlementRecord.created_at
        )
      );

      const responseBody = {
        ok: true,
        settlement: settlementRecord,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_supplier_settlements',
          settlementId,
          responseBody,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(responseBody);
    });

    // 9. Market price comparison input that feeds existing market_prices table
    router.post('/api/v2/produce/market-prices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = `${branchId}:produce:market-prices:${requireIdempotencyKey(request, body)}`;
      const productName = cleanText(body.product_name, 120) || '';
      const marketName = cleanText(body.market_name, 120) || '';
      if (!productName || !marketName) {
        throw new GuardError(400, 'MISSING_MARKET_FIELDS', 'product_name and market_name are required.');
      }

      const skuId = body.sku_id ? cleanText(body.sku_id, 64) : null;
      if (skuId) {
        const skuScope = await env.DB.prepare(
          'SELECT branch_id FROM produce_variable_items WHERE business_id = ? AND sku_id = ? LIMIT 1'
        ).bind(businessId, skuId).first<{ branch_id: string }>();
        if (skuScope && skuScope.branch_id !== branchId) {
          throw new GuardError(404, 'PRODUCE_RESOURCE_NOT_FOUND', 'The requested SKU is not available in this branch.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      const county = body.county ? cleanText(body.county, 64) : null;
      const unit = cleanText(body.unit, 24) || 'kg';
      const qty = Math.max(0.01, Number(body.qty || 1));
      const marketPriceMinor = Math.max(1, cleanInt(body.market_price_minor, 0));
      let ourPricePerKgMinor = Math.max(0, cleanInt(body.our_price_per_kg_minor, 0));

      if (ourPricePerKgMinor === 0 && skuId) {
        const varItem = await env.DB.prepare(
          'SELECT price_per_kg_minor FROM produce_variable_items WHERE business_id = ? AND sku_id = ? AND branch_id = ? LIMIT 1'
        )
          .bind(businessId, skuId, branchId)
          .first<{ price_per_kg_minor: number }>()
          .catch(() => null);
        ourPricePerKgMinor = Number(varItem?.price_per_kg_minor || 0);
      }

      const comparisonStats = computeMarketPriceComparison({
        ourPricePerKgMinor,
        marketPriceMinor,
        qty,
      });

      const recordedDate = cleanIsoDate(body.recorded_date, todayIsoDate());
      const actorUid = effectiveActorUid(ctx);
      const userRow = await env.DB.prepare(
        'SELECT username, vendor_profile FROM users WHERE uid = ? LIMIT 1'
      )
        .bind(ctx.uid)
        .first<{ username: string; vendor_profile: string | null }>()
        .catch(() => null);

      let displayName = userRow?.username || 'Produce Desk';
      if (userRow?.vendor_profile) {
        try {
          const vp = JSON.parse(userRow.vendor_profile) as { shop_name?: string };
          if (vp.shop_name) displayName = cleanText(vp.shop_name, 80) || displayName;
        } catch {
          // ignore JSON parse errors
        }
      }

      const marketPriceId = nextId('mp');
      const comparisonId = nextId('pmcomp');
      const nowIso = new Date().toISOString();
      const anonymous = body.anonymous ? 1 : 0;
      const storeLabel = county ? `${marketName} (${county})` : marketName;
      const brandLabel = cleanText(body.brand, 60) || 'Fresh Produce';

      const compRecord: ProduceMarketComparisonRecord = {
        id: comparisonId,
        business_id: businessId,
        branch_id: branchId,
        sku_id: skuId,
        market_price_id: marketPriceId,
        product_name: productName,
        market_name: marketName,
        county,
        unit,
        qty,
        our_price_per_kg_minor: ourPricePerKgMinor,
        market_price_minor: marketPriceMinor,
        variance_bps: comparisonStats.varianceBps,
        recorded_date: recordedDate,
        notes: body.notes ? cleanText(body.notes, 200) : null,
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const responseBody = {
        ok: true,
        comparison: compRecord,
        market_price_id: marketPriceId,
        position: comparisonStats.position,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO market_prices (
            id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type, image_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'market_comparison', NULL)`
        ).bind(
          marketPriceId,
          ctx.uid,
          productName,
          brandLabel,
          qty,
          unit,
          storeLabel,
          Math.round(marketPriceMinor) / 100,
          anonymous ? 'Anonymous' : displayName,
          recordedDate,
          anonymous
        ),
        env.DB.prepare(
          `INSERT INTO produce_market_comparisons (
            id, business_id, branch_id, sku_id, market_price_id, product_name, market_name,
            county, unit, qty, our_price_per_kg_minor, market_price_minor, variance_bps,
            recorded_date, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          compRecord.id,
          compRecord.business_id,
          compRecord.branch_id,
          compRecord.sku_id,
          compRecord.market_price_id,
          compRecord.product_name,
          compRecord.market_name,
          compRecord.county,
          compRecord.unit,
          compRecord.qty,
          compRecord.our_price_per_kg_minor,
          compRecord.market_price_minor,
          compRecord.variance_bps,
          compRecord.recorded_date,
          compRecord.notes,
          compRecord.idempotency_key,
          compRecord.created_by,
          compRecord.created_at
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'produce_market_comparisons',
          comparisonId,
          responseBody,
          nowIso
        ),
      ]);

      await bumpKvRevision(env.DB, 'market:rev');
      return jsonResponse(responseBody);
    });
  },
};
