import { isBranchBoundRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  addIsoDays,
  buildScienceDraftPoPlans,
  resolveInventorySciencePolicyBundle,
} from '../../../src/shared/inventoryScience/engine.ts';
import type {
  CostLayerBatchInput,
  DailySkuDemandRow,
  GrnLeadTimeSampleInput,
  InventoryAdjustmentLossInput,
  InventoryScienceDatasetPayload,
  InventoryScienceRuleKey,
  InventoryScienceRuleRecord,
  InventoryScienceRuleUnit,
  InventoryScienceSkuMetric,
  InventoryScienceSkuRawInput,
  OpenPoArrivalInput,
  ScienceDraftPoPlan,
  StocktakeShrinkageSampleInput,
  SupplierQuoteOptionInput,
  SupplierReliabilityInput,
} from '../../../src/shared/inventoryScience/types.ts';
import {
  computePurchaseOrderLines,
  evaluatePoApprovalRequirement,
  ProcurementDomainError,
  resolveProcurementPolicyBundle,
} from '../../../src/shared/procurement/engine.ts';
import type {
  ProcurementRuleRecord,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
} from '../../../src/shared/procurement/types.ts';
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
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';
import type { WorkerModule } from '../registry.ts';

const RULE_UNIT_MAP: Record<InventoryScienceRuleKey, InventoryScienceRuleUnit> = {
  ORDERING_COST_MINOR: 'minor',
  ANNUAL_CARRYING_COST_BPS: 'bps',
  TARGET_SERVICE_LEVEL_BPS: 'bps',
  DEAD_STOCK_DAYS: 'days',
  EXPIRY_WARNING_DAYS: 'days',
  EXCESS_COVER_DAYS: 'days',
  DEFAULT_LEAD_TIME_DAYS: 'days',
  ANALYSIS_WINDOW_DAYS: 'days',
  MIN_SAMPLE_DAYS: 'count',
};

function isInventoryScienceBranchRestricted(ctx: Parameters<typeof resolveConsolidatedOrBranchScope>[0]): boolean {
  const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
  return (
    isBranchBoundRole(ctx.role) ||
    (activeAssignments.length > 0 && !activeAssignments.some((assignment) => assignment.scope_type !== 'branch'))
  );
}

async function scopeInventoryScienceIdempotencyKey(
  rawKey: string,
  businessId: string,
  branchId: string,
  operation: string,
  resourceId = ''
): Promise<string> {
  const payload = `${businessId}:${branchId}:${operation}:${resourceId}:${rawKey}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadScienceRulesForBranch(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchId: string
): Promise<InventoryScienceRuleRecord[]> {
  if (branchId === '*') {
    return ensureDefaultScienceRulesSeeded(db, businessId, actorUid);
  }
  const res = await db.prepare(
    `SELECT id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
     FROM inventory_science_rules
     WHERE business_id = ? AND branch_id IN ('*', ?)
     ORDER BY effective_from DESC, rule_key ASC
     LIMIT 100`
  ).bind(businessId, branchId).all<InventoryScienceRuleRecord>();
  return res.results || [];
}

const DEFAULT_SEED_SCIENCE_RULES: ReadonlyArray<{
  key: InventoryScienceRuleKey;
  valueInt: number;
  unit: InventoryScienceRuleUnit;
  note: string;
}> = [
  {
    key: 'ORDERING_COST_MINOR',
    valueInt: 50000,
    unit: 'minor',
    note: 'Default fixed ordering & admin cost per PO (KES 500.00) used in EOQ formula.',
  },
  {
    key: 'ANNUAL_CARRYING_COST_BPS',
    valueInt: 2400,
    unit: 'bps',
    note: 'Default annual inventory carrying cost rate (24.00% = 2400 bps covering capital, storage, insurance).',
  },
  {
    key: 'TARGET_SERVICE_LEVEL_BPS',
    valueInt: 9500,
    unit: 'bps',
    note: 'Default cycle service level target (95.00% = 9500 bps) for safety stock z-score.',
  },
  {
    key: 'DEAD_STOCK_DAYS',
    valueInt: 90,
    unit: 'days',
    note: 'Days without sale or excess cover threshold for dead-stock & obsolescence risk.',
  },
  {
    key: 'EXPIRY_WARNING_DAYS',
    valueInt: 30,
    unit: 'days',
    note: 'Near-expiry horizon in days for batch expiry exposure scoring.',
  },
  {
    key: 'EXCESS_COVER_DAYS',
    valueInt: 60,
    unit: 'days',
    note: 'Target cover window in days above which stock is evaluated for excess probability.',
  },
  {
    key: 'DEFAULT_LEAD_TIME_DAYS',
    valueInt: 7,
    unit: 'days',
    note: 'Fallback supplier lead time in days when observed GRN/PO lead-time sample size is zero.',
  },
  {
    key: 'ANALYSIS_WINDOW_DAYS',
    valueInt: 90,
    unit: 'days',
    note: 'Default lookback calendar window in days for demand and shrinkage sampling.',
  },
  {
    key: 'MIN_SAMPLE_DAYS',
    valueInt: 7,
    unit: 'count',
    note: 'Minimum observed calendar days required before emitting probabilistic stockout messages.',
  },
];

async function ensureInventoryScienceSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'inventory_science',
    requiredTables: ['inventory_science_rules', 'inventory_science_snapshots'],
    localBootstrap: async (targetDb) => {
      const stmts = [
        targetDb.prepare(`CREATE TABLE IF NOT EXISTS inventory_science_rules (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL DEFAULT '*',
        rule_key TEXT NOT NULL CHECK (
          rule_key IN (
            'ORDERING_COST_MINOR',
            'ANNUAL_CARRYING_COST_BPS',
            'TARGET_SERVICE_LEVEL_BPS',
            'DEAD_STOCK_DAYS',
            'EXPIRY_WARNING_DAYS',
            'EXCESS_COVER_DAYS',
            'DEFAULT_LEAD_TIME_DAYS',
            'ANALYSIS_WINDOW_DAYS',
            'MIN_SAMPLE_DAYS'
          )
        ),
        value_int INTEGER NOT NULL CHECK (value_int >= 0),
        unit TEXT NOT NULL CHECK (unit IN ('minor', 'bps', 'days', 'count')),
        effective_from TEXT NOT NULL,
        effective_to TEXT,
        verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
          CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        note TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, branch_id, rule_key, effective_from)
      )`),
      targetDb.prepare(
        `CREATE INDEX IF NOT EXISTS idx_inv_science_rules_lookup
         ON inventory_science_rules (business_id, branch_id, rule_key, effective_from DESC)`
      ),
      targetDb.prepare(`CREATE TABLE IF NOT EXISTS inventory_science_snapshots (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL DEFAULT 'main',
        warehouse_id TEXT NOT NULL DEFAULT 'default',
        sku_id TEXT NOT NULL,
        sku_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        as_of_date TEXT NOT NULL,
        sample_start_date TEXT NOT NULL,
        sample_end_date TEXT NOT NULL,
        sample_days INTEGER NOT NULL DEFAULT 0,
        demand_observations INTEGER NOT NULL DEFAULT 0,
        lead_time_observations INTEGER NOT NULL DEFAULT 0,
        shrinkage_observations INTEGER NOT NULL DEFAULT 0,
        qty_on_hand REAL NOT NULL DEFAULT 0,
        available_qty REAL NOT NULL DEFAULT 0,
        open_po_qty REAL NOT NULL DEFAULT 0,
        unit_cost_minor INTEGER NOT NULL DEFAULT 0,
        stock_value_minor INTEGER NOT NULL DEFAULT 0,
        mean_daily_demand REAL NOT NULL DEFAULT 0,
        demand_stddev REAL NOT NULL DEFAULT 0,
        mean_lead_time_days REAL NOT NULL DEFAULT 0,
        lead_time_stddev_days REAL NOT NULL DEFAULT 0,
        eoq REAL NOT NULL DEFAULT 0,
        safety_stock REAL NOT NULL DEFAULT 0,
        reorder_point REAL NOT NULL DEFAULT 0,
        stockout_prob_bps INTEGER,
        excess_prob_bps INTEGER,
        inventory_turnover REAL,
        days_inventory_outstanding REAL,
        carrying_cost_annual_minor INTEGER NOT NULL DEFAULT 0,
        carrying_cost_period_minor INTEGER NOT NULL DEFAULT 0,
        dead_stock_risk_tier TEXT NOT NULL DEFAULT 'NONE'
          CHECK (dead_stock_risk_tier IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
        dead_stock_risk_bps INTEGER NOT NULL DEFAULT 0,
        dead_stock_value_minor INTEGER NOT NULL DEFAULT 0,
        days_since_last_sale INTEGER,
        expiry_risk_tier TEXT NOT NULL DEFAULT 'NONE'
          CHECK (expiry_risk_tier IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
        expiry_at_risk_qty REAL NOT NULL DEFAULT 0,
        expiry_at_risk_value_minor INTEGER NOT NULL DEFAULT 0,
        earliest_expiry_date TEXT,
        shrinkage_rate_bps INTEGER,
        shrinkage_qty REAL NOT NULL DEFAULT 0,
        shrinkage_loss_minor INTEGER NOT NULL DEFAULT 0,
        supplier_id TEXT,
        supplier_name TEXT,
        supplier_reliability_bps INTEGER,
        supplier_on_time_bps INTEGER,
        supplier_accuracy_bps INTEGER,
        stockout_message TEXT,
        excess_message TEXT,
        recommendation_action TEXT NOT NULL DEFAULT 'HOLD'
          CHECK (
            recommendation_action IN (
              'REORDER',
              'EXPEDITE',
              'CLEARANCE_DISCOUNT',
              'EXPIRY_DISPOSAL_RISK',
              'INVESTIGATE_SHRINKAGE',
              'HOLD',
              'INSUFFICIENT_DATA'
            )
          ),
        suggested_order_qty REAL NOT NULL DEFAULT 0,
        tax_ty_cd TEXT NOT NULL DEFAULT 'B',
        computed_by TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, branch_id, warehouse_id, sku_id)
      )`),
      targetDb.prepare(
        `CREATE INDEX IF NOT EXISTS idx_inv_science_snap_lookup
         ON inventory_science_snapshots (business_id, branch_id, warehouse_id, stockout_prob_bps DESC, updated_at DESC)`
      ),
      targetDb.prepare(
        `CREATE INDEX IF NOT EXISTS idx_inv_science_snap_sku
         ON inventory_science_snapshots (business_id, sku_id, updated_at DESC)`
      ),
      ];
      await runBatches(targetDb, stmts);
    },
  });
}

async function ensureDefaultScienceRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<InventoryScienceRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM inventory_science_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<InventoryScienceRuleRecord>();
  const rows = existing.results || [];
  if (rows.length > 0) return rows;

  const nowIso = new Date().toISOString();
  await runBatches(
    db,
    DEFAULT_SEED_SCIENCE_RULES.map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO inventory_science_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(
          `isr_seed_${businessId}_${r.key.toLowerCase()}`,
          businessId,
          r.key,
          r.valueInt,
          r.unit,
          r.note,
          actorUid,
          nowIso,
          nowIso
        )
    )
  );

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM inventory_science_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<InventoryScienceRuleRecord>();
  return reloaded.results || [];
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status, note
         FROM tax_rate_rules
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .all<TaxRateRuleRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

async function loadProcurementRulesForBusiness(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<ProcurementRuleRecord[]> {
  const selectSql = `SELECT id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
     FROM procurement_rules
     WHERE business_id = ?
     ORDER BY effective_from DESC
     LIMIT 100`;
  const res = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<ProcurementRuleRecord>()
    .catch(() => ({ results: [] as ProcurementRuleRecord[] }));
  if ((res.results || []).length > 0) return res.results || [];

  const nowIso = new Date().toISOString();
  const procDefaults: Array<[string, number, string, string]> = [
    ['PO_APPROVAL_LIMIT_L1_MINOR', 1_000_000, 'minor', 'Default Level-1 PO approval limit (KES 10,000.00).'],
    ['PO_APPROVAL_LIMIT_L2_MINOR', 5_000_000, 'minor', 'Default Level-2 dual-signature PO approval limit (KES 50,000.00).'],
    ['MATCH_QTY_TOLERANCE_BPS', 200, 'bps', 'Default 3-way match quantity tolerance (2.00%).'],
    ['MATCH_PRICE_TOLERANCE_BPS', 100, 'bps', 'Default 3-way match unit price tolerance (1.00%).'],
    ['SUPPLIER_WEIGHT_DELIVERY_BPS', 3500, 'bps', 'Supplier evaluation weight for on-time delivery.'],
    ['SUPPLIER_WEIGHT_ACCURACY_BPS', 3500, 'bps', 'Supplier evaluation weight for accuracy.'],
    ['SUPPLIER_WEIGHT_PRICE_BPS', 3000, 'bps', 'Supplier evaluation weight for price competitiveness.'],
    ['REORDER_MAX_DRAFT_LINES', 50, 'count', 'Maximum lines per reorder-driven draft PO batch.'],
  ];
  await runBatches(
    db,
    procDefaults.map(([key, val, unit, note]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO procurement_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(
          `pr_seed_${businessId}_${key.toLowerCase()}`,
          businessId,
          key,
          val,
          unit,
          note,
          actorUid,
          nowIso,
          nowIso
        )
    )
  ).catch(() => undefined);

  const reloaded = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<ProcurementRuleRecord>()
    .catch(() => ({ results: [] as ProcurementRuleRecord[] }));
  return reloaded.results || [];
}

function makeDocNo(prefix: string, dateStr: string): string {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 8) || '2026';
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${ym}-${rand}`;
}

export const inventoryScienceModule: WorkerModule = {
  name: 'inventory_science',
  register(router) {
    // 1. Effective-dated Inventory Science Rules
    router.get('/api/v2/inventory-science/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      await ensureInventoryScienceSchema(env.DB, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(
        ctx, url.searchParams.get('branch_id'), { allowStar: true }
      );
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      try {
        const rules = await loadScienceRulesForBranch(
          env.DB,
          businessId,
          effectiveActorUid(ctx),
          branchId
        );
        const policy = resolveInventorySciencePolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: asOfDate,
        });
        return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId, rules, policy });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/inventory-science/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = cleanText(body.branch_id, 48);
      const branchId =
        requestedBranch === '*'
          ? (resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true }) === '__consolidated__' ? '*' : resolveBranchId(ctx, undefined))
          : resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      await ensureInventoryScienceSchema(env.DB, env);

      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const ruleKey = String(body.rule_key || '').trim().toUpperCase() as InventoryScienceRuleKey;
        if (!(ruleKey in RULE_UNIT_MAP)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported Inventory Science rule_key '${ruleKey}'.`);
        }
        const valueInt = Math.trunc(Number(body.value_int));
        if (!Number.isFinite(valueInt) || valueInt < 0) {
          throw new GuardError(400, 'INVALID_RULE_VALUE', 'value_int must be a non-negative integer.');
        }

        const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
        const idempotencyKey = await scopeInventoryScienceIdempotencyKey(
          rawIdempotencyKey, businessId, branchId, 'rules:upsert', `${ruleKey}:${effectiveFrom}`
        );
        const prior = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);
        const effectiveTo = cleanText(body.effective_to, 10);
        const verStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const note = cleanText(body.note, 240);
        const unit = RULE_UNIT_MAP[ruleKey];
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const id = nextId('isr');

        await runBatches(env.DB, [
          env.DB
            .prepare(
              `INSERT INTO inventory_science_rules (
                id, business_id, branch_id, rule_key, value_int, unit,
                effective_from, effective_to, verification_status, active, note,
                created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
              ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
                value_int = excluded.value_int,
                effective_to = excluded.effective_to,
                verification_status = excluded.verification_status,
                active = 1,
                note = excluded.note,
                updated_at = excluded.updated_at`
            )
            .bind(
              id,
              businessId,
              branchId,
              ruleKey,
              valueInt,
              unit,
              effectiveFrom,
              effectiveTo,
              verStatus,
              note,
              actorUid,
              nowIso,
              nowIso
            ),
        ]);

        const allRules = await ensureDefaultScienceRulesSeeded(env.DB, businessId, actorUid);
        const rules = branchId === '*'
          ? allRules
          : allRules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
        const policy = resolveInventorySciencePolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId === '*' ? 'main' : branchId,
          as_of_date: todayIsoDate(),
        });
        const payload = { ok: true, business_id: businessId, branch_id: branchId, rules, policy };
        await runBatches(env.DB, [
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'inventory_science_rules',
            id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 2. Bounded Inputs for Client Web Worker (ZERO heavy math inside Cloudflare Worker)
    router.get('/api/v2/inventory-science/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      await ensureInventoryScienceSchema(env.DB, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const warehouseId = cleanText(url.searchParams.get('warehouse_id'), 48) || 'default';
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const branchRestricted = isInventoryScienceBranchRestricted(ctx);

      try {
        const rules = await loadScienceRulesForBranch(env.DB, businessId, actorUid, branchId);
        const policy = resolveInventorySciencePolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: asOfDate,
        });

        const reqWindow = Number(url.searchParams.get('window_days'));
        const windowDays =
          Number.isFinite(reqWindow) && reqWindow >= 7 && reqWindow <= 365
            ? Math.trunc(reqWindow)
            : policy.analysis_window_days;

        const reqFrom = cleanText(url.searchParams.get('from_date'), 10);
        const sampleEndDate = asOfDate;
        const sampleStartDate =
          reqFrom && reqFrom <= sampleEndDate
            ? reqFrom
            : addIsoDays(sampleEndDate, -(windowDays - 1));

        const [
          skusRes,
          stockRes,
          reorderRulesRes,
          openPoRes,
          demandRes,
          layersRes,
          grnLtRes,
          stocktakeRes,
          adjRes,
          supScoreRes,
          supQuotesRes,
          suppliersRes,
        ] = await Promise.all([
          env.DB
            .prepare(
              `SELECT id, name, category, cost_price_minor, sell_price_minor, tax_ty_cd
               FROM vendor_skus
               WHERE business_id = ? AND deleted_at IS NULL
               ORDER BY name ASC
               LIMIT 250`
            )
            .bind(businessId)
            .all<{
              id: string;
              name: string;
              category: string;
              cost_price_minor: number;
              sell_price_minor: number;
              tax_ty_cd: string | null;
            }>(),
          env.DB
            .prepare(
              `SELECT sku_id, qty, reserved_qty
               FROM vendor_stock_levels
               WHERE business_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
               LIMIT 300`
            )
            .bind(businessId, branchId, warehouseId)
            .all<{ sku_id: string; qty: number; reserved_qty: number }>(),
          env.DB
            .prepare(
              `SELECT sku_id, reorder_point, reorder_qty, max_qty, preferred_supplier, lead_time_days
               FROM warehouse_reorder_rules
               WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
                 AND active = 1 AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
               ORDER BY effective_from DESC
               LIMIT 250`
            )
            .bind(businessId, branchId, warehouseId, asOfDate, asOfDate)
            .all<{
              sku_id: string;
              reorder_point: number;
              reorder_qty: number;
              max_qty: number | null;
              preferred_supplier: string | null;
              lead_time_days: number;
            }>(),
          env.DB
            .prepare(
              `SELECT pol.sku_id,
                      SUM(MAX(0, pol.qty_ordered - pol.qty_received)) AS open_qty,
                      MIN(po.expected_delivery_date) AS expected_delivery_date
               FROM purchase_order_lines pol
               JOIN purchase_orders po ON po.id = pol.po_id AND po.business_id = pol.business_id
               WHERE pol.business_id = ?
                 AND po.branch_id = ?
                 AND po.warehouse_id = ?
                 AND po.status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED')
                 AND pol.sku_id IS NOT NULL
               GROUP BY pol.sku_id
               LIMIT 300`
            )
            .bind(businessId, branchId, warehouseId)
            .all<OpenPoArrivalInput>(),
          env.DB
            .prepare(
              `SELECT sku_id, business_date, qty_sold, qty_returned, qty_restocked, qty_adjusted,
                      cogs_minor, revenue_minor, tx_count
               FROM daily_sku_branch_summary
               WHERE business_id = ?
                 AND branch_id = ?
                 AND business_date >= ?
                 AND business_date <= ?
               ORDER BY business_date DESC
               LIMIT 3000`
            )
            .bind(businessId, branchId, sampleStartDate, sampleEndDate)
            .all<DailySkuDemandRow>(),
          env.DB
            .prepare(
              `SELECT id, sku_id, batch_no, receipt_date, expiry_date, remaining_qty, remaining_value_minor, unit_cost_minor
               FROM inventory_cost_layers
               WHERE business_id = ?
                 AND branch_id = ?
                 AND warehouse_id = ?
                 AND status != 'EXHAUSTED'
                 AND remaining_qty > 0
               ORDER BY receipt_date ASC
               LIMIT 500`
            )
            .bind(businessId, branchId, warehouseId)
            .all<CostLayerBatchInput>(),
          env.DB
            .prepare(
              `SELECT grnl.sku_id, grn.supplier_id, grn.supplier_name,
                      po.po_date, po.issued_at, grn.received_date, grn.promised_date,
                      grnl.qty_delivered, grnl.qty_accepted, grnl.qty_rejected
               FROM goods_received_note_lines grnl
               JOIN goods_received_notes grn ON grn.id = grnl.grn_id AND grn.business_id = grnl.business_id
               JOIN purchase_orders po ON po.id = grn.po_id AND po.business_id = grn.business_id
               WHERE grnl.business_id = ?
                 AND grn.branch_id = ?
                 AND grn.warehouse_id = ?
                 AND po.branch_id = ?
                 AND po.warehouse_id = ?
                 AND grn.status != 'VOID'
                 AND grn.received_date >= ?
                 AND grn.received_date <= ?
                 AND grnl.sku_id IS NOT NULL
               ORDER BY grn.received_date DESC
               LIMIT 300`
            )
            .bind(
              businessId, branchId, warehouseId, branchId, warehouseId,
              addIsoDays(sampleEndDate, -180), sampleEndDate
            )
            .all<GrnLeadTimeSampleInput>(),
          env.DB
            .prepare(
              `SELECT stl.sku_id, sts.count_date, stl.system_qty, stl.counted_qty,
                      stl.variance_qty, stl.variance_minor, stl.reason_code
               FROM stocktake_lines stl
               JOIN stocktake_sessions sts ON sts.id = stl.session_id AND sts.business_id = stl.business_id
               WHERE stl.business_id = ?
                 AND sts.branch_id = ?
                 AND sts.warehouse_id = ?
                 AND sts.status IN ('APPROVED', 'POSTED')
                 AND sts.count_date >= ?
                 AND sts.count_date <= ?
               ORDER BY sts.count_date DESC
               LIMIT 300`
            )
            .bind(businessId, branchId, warehouseId, sampleStartDate, sampleEndDate)
            .all<StocktakeShrinkageSampleInput>(),
          env.DB
            .prepare(
              `SELECT sku_id, movement_date, qty_delta, total_cost_minor, reason_code
               FROM inventory_movements
               WHERE business_id = ?
                 AND branch_id = ?
                 AND warehouse_id = ?
                 AND movement_type = 'ADJUSTMENT'
                 AND qty_delta < 0
                 AND movement_date >= ?
                 AND movement_date <= ?
               ORDER BY movement_date DESC
               LIMIT 300`
            )
            .bind(businessId, branchId, warehouseId, sampleStartDate, sampleEndDate)
            .all<InventoryAdjustmentLossInput>(),
          branchRestricted
            ? Promise.resolve({ results: [] as SupplierReliabilityInput[] })
            : env.DB
            .prepare(
              `SELECT supplier_id, supplier_name, grn_count, on_time_count,
                      total_delivered_qty, total_accepted_qty,
                      delivery_score_bps, accuracy_score_bps, price_score_bps, composite_score_bps
               FROM supplier_score_snapshots
               WHERE business_id = ?
               ORDER BY composite_score_bps DESC
               LIMIT 100`
            )
            .bind(businessId)
            .all<SupplierReliabilityInput>(),
          env.DB
            .prepare(
              `SELECT supplier_id, supplier_name, sku_id, unit_cost_minor, lead_time_days, effective_date
               FROM supplier_price_history
               WHERE business_id = ? AND branch_id = ?
               ORDER BY effective_date DESC, created_at DESC
               LIMIT 300`
            )
            .bind(businessId, branchId)
            .all<SupplierQuoteOptionInput>(),
          env.DB
            .prepare('SELECT id, name FROM ap_suppliers WHERE business_id = ? LIMIT 100')
            .bind(businessId)
            .all<{ id: string; name: string }>(),
        ]);

        const stockBySku = new Map((stockRes.results || []).map((s) => [s.sku_id, s]));
        const openPoBySku = new Map((openPoRes.results || []).map((o) => [o.sku_id, o]));
        const supNameById = new Map((suppliersRes.results || []).map((s) => [s.id, s.name]));
        const supByLowerName = new Map(
          (suppliersRes.results || []).map((s) => [s.name.toLowerCase(), s])
        );

        const ruleBySku = new Map<
          string,
          {
            sku_id: string;
            reorder_point: number;
            reorder_qty: number;
            max_qty: number | null;
            preferred_supplier: string | null;
            lead_time_days: number;
          }
        >();
        for (const r of reorderRulesRes.results || []) {
          if (!ruleBySku.has(r.sku_id)) ruleBySku.set(r.sku_id, r);
        }

        const skus: InventoryScienceSkuRawInput[] = (skusRes.results || []).map((sku) => {
          const stk = stockBySku.get(sku.id);
          const rule = ruleBySku.get(sku.id);
          const openPo = openPoBySku.get(sku.id);
          let prefSupId = rule?.preferred_supplier || null;
          let prefSupName = prefSupId ? supNameById.get(prefSupId) || null : null;
          if (prefSupId && !prefSupName) {
            const byName = supByLowerName.get(prefSupId.toLowerCase());
            if (byName) {
              prefSupId = byName.id;
              prefSupName = byName.name;
            }
          }
          return {
            sku_id: sku.id,
            sku_name: sku.name,
            category: sku.category || 'General',
            tax_ty_cd: sku.tax_ty_cd || 'B',
            qty_on_hand: Number(stk?.qty || 0),
            reserved_qty: Number(stk?.reserved_qty || 0),
            unit_cost_minor: Number(sku.cost_price_minor || 0),
            sell_price_minor: Number(sku.sell_price_minor || 0),
            rule_reorder_point: rule?.reorder_point ?? null,
            rule_reorder_qty: rule?.reorder_qty ?? null,
            rule_max_qty: rule?.max_qty ?? null,
            rule_lead_time_days: rule?.lead_time_days ?? null,
            preferred_supplier_id: prefSupId,
            preferred_supplier_name: prefSupName,
            open_po_qty: Number(openPo?.open_qty || 0),
            next_open_po_delivery_date: openPo?.expected_delivery_date ?? null,
          };
        });

        const dataset: InventoryScienceDatasetPayload = {
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          as_of_date: asOfDate,
          sample_start_date: sampleStartDate,
          sample_end_date: sampleEndDate,
          policy,
          skus,
          daily_demand: demandRes.results || [],
          cost_layers: layersRes.results || [],
          lead_time_samples: grnLtRes.results || [],
          stocktake_samples: stocktakeRes.results || [],
          adjustment_losses: adjRes.results || [],
          supplier_scores: supScoreRes.results || [],
          supplier_quotes: supQuotesRes.results || [],
          open_po_arrivals: openPoRes.results || [],
        };

        return jsonResponse({ ok: true, dataset, rules });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 3. Read & Persist Client-Computed Inventory Science Snapshots
    router.get('/api/v2/inventory-science/snapshots', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      await ensureInventoryScienceSchema(env.DB, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const warehouseId = cleanText(url.searchParams.get('warehouse_id'), 48) || 'default';

      try {
        const res = await env.DB
          .prepare(
            `SELECT * FROM inventory_science_snapshots
             WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             ORDER BY COALESCE(stockout_prob_bps, -1) DESC, stock_value_minor DESC
             LIMIT 300`
          )
          .bind(businessId, branchId, warehouseId)
          .all<InventoryScienceSkuMetric>();
        return jsonResponse({
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          snapshots: res.results || [],
        });
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/inventory-science/snapshots', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      await ensureInventoryScienceSchema(env.DB, env);

      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
        const metrics = Array.isArray(body.metrics)
          ? (body.metrics as InventoryScienceSkuMetric[])
          : [];
        if (metrics.length === 0) {
          throw new GuardError(400, 'EMPTY_METRICS', 'metrics array is required.');
        }
        if (metrics.length > 250) {
          throw new GuardError(400, 'BATCH_TOO_LARGE', 'Maximum 250 SKU snapshots per request.');
        }
        const requestedSkuIds = metrics.map((metric) =>
          metric && typeof metric === 'object' ? cleanText(metric.sku_id, 80) : null
        );
        if (requestedSkuIds.some((skuId) => !skuId) || new Set(requestedSkuIds).size !== metrics.length) {
          throw new GuardError(400, 'INVALID_METRICS', 'Each snapshot must reference one distinct valid sku_id.');
        }
        const skuIds = requestedSkuIds.filter((skuId): skuId is string => Boolean(skuId));
        const placeholders = skuIds.map(() => '?').join(', ');
        const skuRes = await env.DB.prepare(
          `SELECT id, name FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`
        )
          .bind(businessId, ...skuIds)
          .all<{ id: string; name: string }>();
        if ((skuRes.results || []).length !== skuIds.length) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'Every snapshot SKU must belong to this business.');
        }
        const skuNameById = new Map((skuRes.results || []).map((sku) => [sku.id, sku.name]));
        const idempotencyKey = await scopeInventoryScienceIdempotencyKey(
          rawIdempotencyKey, businessId, branchId, 'snapshots:save', warehouseId
        );
        const prior = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(ctx);
        const stmts: D1Statement[] = [];

        for (const m of metrics) {
          const skuId = cleanText(m.sku_id, 80);
          if (!skuId) {
            throw new GuardError(400, 'INVALID_METRICS', 'Each snapshot must include a valid sku_id.');
          }
          const skuName = skuNameById.get(skuId);
          if (!skuName) {
            throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${skuId}' does not belong to this business.`);
          }
          const snapId = `iss_${businessId.slice(0, 10)}_${branchId.slice(0, 8)}_${warehouseId.slice(0, 8)}_${skuId.slice(0, 24)}`;
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO inventory_science_snapshots (
                  id, business_id, branch_id, warehouse_id, sku_id, sku_name, category,
                  as_of_date, sample_start_date, sample_end_date, sample_days,
                  demand_observations, lead_time_observations, shrinkage_observations,
                  qty_on_hand, available_qty, open_po_qty, unit_cost_minor, stock_value_minor,
                  mean_daily_demand, demand_stddev, mean_lead_time_days, lead_time_stddev_days,
                  eoq, safety_stock, reorder_point,
                  stockout_prob_bps, excess_prob_bps, inventory_turnover, days_inventory_outstanding,
                  carrying_cost_annual_minor, carrying_cost_period_minor,
                  dead_stock_risk_tier, dead_stock_risk_bps, dead_stock_value_minor, days_since_last_sale,
                  expiry_risk_tier, expiry_at_risk_qty, expiry_at_risk_value_minor, earliest_expiry_date,
                  shrinkage_rate_bps, shrinkage_qty, shrinkage_loss_minor,
                  supplier_id, supplier_name, supplier_reliability_bps, supplier_on_time_bps, supplier_accuracy_bps,
                  stockout_message, excess_message, recommendation_action, suggested_order_qty, tax_ty_cd,
                  computed_by, idempotency_key, updated_at
                ) VALUES (
                  ?, ?, ?, ?, ?, ?, ?,
                  ?, ?, ?, ?,
                  ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?, ?, ?,
                  ?, ?, ?,
                  ?, ?, ?, ?,
                  ?, ?,
                  ?, ?, ?, ?,
                  ?, ?, ?, ?,
                  ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?, ?
                )
                ON CONFLICT(business_id, branch_id, warehouse_id, sku_id) DO UPDATE SET
                  sku_name = excluded.sku_name,
                  category = excluded.category,
                  as_of_date = excluded.as_of_date,
                  sample_start_date = excluded.sample_start_date,
                  sample_end_date = excluded.sample_end_date,
                  sample_days = excluded.sample_days,
                  demand_observations = excluded.demand_observations,
                  lead_time_observations = excluded.lead_time_observations,
                  shrinkage_observations = excluded.shrinkage_observations,
                  qty_on_hand = excluded.qty_on_hand,
                  available_qty = excluded.available_qty,
                  open_po_qty = excluded.open_po_qty,
                  unit_cost_minor = excluded.unit_cost_minor,
                  stock_value_minor = excluded.stock_value_minor,
                  mean_daily_demand = excluded.mean_daily_demand,
                  demand_stddev = excluded.demand_stddev,
                  mean_lead_time_days = excluded.mean_lead_time_days,
                  lead_time_stddev_days = excluded.lead_time_stddev_days,
                  eoq = excluded.eoq,
                  safety_stock = excluded.safety_stock,
                  reorder_point = excluded.reorder_point,
                  stockout_prob_bps = excluded.stockout_prob_bps,
                  excess_prob_bps = excluded.excess_prob_bps,
                  inventory_turnover = excluded.inventory_turnover,
                  days_inventory_outstanding = excluded.days_inventory_outstanding,
                  carrying_cost_annual_minor = excluded.carrying_cost_annual_minor,
                  carrying_cost_period_minor = excluded.carrying_cost_period_minor,
                  dead_stock_risk_tier = excluded.dead_stock_risk_tier,
                  dead_stock_risk_bps = excluded.dead_stock_risk_bps,
                  dead_stock_value_minor = excluded.dead_stock_value_minor,
                  days_since_last_sale = excluded.days_since_last_sale,
                  expiry_risk_tier = excluded.expiry_risk_tier,
                  expiry_at_risk_qty = excluded.expiry_at_risk_qty,
                  expiry_at_risk_value_minor = excluded.expiry_at_risk_value_minor,
                  earliest_expiry_date = excluded.earliest_expiry_date,
                  shrinkage_rate_bps = excluded.shrinkage_rate_bps,
                  shrinkage_qty = excluded.shrinkage_qty,
                  shrinkage_loss_minor = excluded.shrinkage_loss_minor,
                  supplier_id = excluded.supplier_id,
                  supplier_name = excluded.supplier_name,
                  supplier_reliability_bps = excluded.supplier_reliability_bps,
                  supplier_on_time_bps = excluded.supplier_on_time_bps,
                  supplier_accuracy_bps = excluded.supplier_accuracy_bps,
                  stockout_message = excluded.stockout_message,
                  excess_message = excluded.excess_message,
                  recommendation_action = excluded.recommendation_action,
                  suggested_order_qty = excluded.suggested_order_qty,
                  tax_ty_cd = excluded.tax_ty_cd,
                  computed_by = excluded.computed_by,
                  idempotency_key = excluded.idempotency_key,
                  updated_at = excluded.updated_at`
              )
              .bind(
                snapId,
                businessId,
                branchId,
                warehouseId,
                skuId,
                skuName,
                cleanText(m.category, 64) || 'General',
                cleanText(m.as_of_date, 10) || todayIsoDate(),
                cleanText(m.sample_start_date, 10) || todayIsoDate(),
                cleanText(m.sample_end_date, 10) || todayIsoDate(),
                Math.max(0, Math.trunc(Number(m.sample_days || 0))),
                Math.max(0, Math.trunc(Number(m.demand_observations || 0))),
                Math.max(0, Math.trunc(Number(m.lead_time_observations || 0))),
                Math.max(0, Math.trunc(Number(m.shrinkage_observations || 0))),
                Number(m.qty_on_hand || 0),
                Number(m.available_qty || 0),
                Number(m.open_po_qty || 0),
                Math.max(0, Math.round(Number(m.unit_cost_minor || 0))),
                Math.max(0, Math.round(Number(m.stock_value_minor || 0))),
                Number(m.mean_daily_demand || 0),
                Number(m.demand_stddev || 0),
                Number(m.mean_lead_time_days || 0),
                Number(m.lead_time_stddev_days || 0),
                Number(m.eoq || 0),
                Number(m.safety_stock || 0),
                Number(m.reorder_point || 0),
                m.stockout_prob_bps === null || m.stockout_prob_bps === undefined
                  ? null
                  : Math.trunc(Number(m.stockout_prob_bps)),
                m.excess_prob_bps === null || m.excess_prob_bps === undefined
                  ? null
                  : Math.trunc(Number(m.excess_prob_bps)),
                m.inventory_turnover === null || m.inventory_turnover === undefined
                  ? null
                  : Number(m.inventory_turnover),
                m.days_inventory_outstanding === null || m.days_inventory_outstanding === undefined
                  ? null
                  : Number(m.days_inventory_outstanding),
                Math.max(0, Math.round(Number(m.carrying_cost_annual_minor || 0))),
                Math.max(0, Math.round(Number(m.carrying_cost_period_minor || 0))),
                m.dead_stock_risk_tier || 'NONE',
                Math.max(0, Math.trunc(Number(m.dead_stock_risk_bps || 0))),
                Math.max(0, Math.round(Number(m.dead_stock_value_minor || 0))),
                m.days_since_last_sale === null || m.days_since_last_sale === undefined
                  ? null
                  : Math.trunc(Number(m.days_since_last_sale)),
                m.expiry_risk_tier || 'NONE',
                Number(m.expiry_at_risk_qty || 0),
                Math.max(0, Math.round(Number(m.expiry_at_risk_value_minor || 0))),
                cleanText(m.earliest_expiry_date, 10),
                m.shrinkage_rate_bps === null || m.shrinkage_rate_bps === undefined
                  ? null
                  : Math.trunc(Number(m.shrinkage_rate_bps)),
                Number(m.shrinkage_qty || 0),
                Math.max(0, Math.round(Number(m.shrinkage_loss_minor || 0))),
                cleanText(m.supplier_id, 80),
                cleanText(m.supplier_name, 140),
                m.supplier_reliability_bps === null || m.supplier_reliability_bps === undefined
                  ? null
                  : Math.trunc(Number(m.supplier_reliability_bps)),
                m.supplier_on_time_bps === null || m.supplier_on_time_bps === undefined
                  ? null
                  : Math.trunc(Number(m.supplier_on_time_bps)),
                m.supplier_accuracy_bps === null || m.supplier_accuracy_bps === undefined
                  ? null
                  : Math.trunc(Number(m.supplier_accuracy_bps)),
                cleanText(m.stockout_message, 320),
                cleanText(m.excess_message, 320),
                m.recommendation_action || 'HOLD',
                Math.max(0, Number(m.suggested_order_qty || 0)),
                cleanText(m.tax_ty_cd, 4) || 'B',
                actorUid,
                idempotencyKey,
                nowIso
              )
          );
        }

        const payload = {
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          saved_count: stmts.length,
          updated_at: nowIso,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'inventory_science_snapshots',
            `${branchId}_${warehouseId}`,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 4. Feed Inventory Science Suggestions into Prompt 27 Draft POs (System Drafts, Human Approval Required)
    router.post('/api/v2/inventory-science/draft-pos', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      await ensureInventoryScienceSchema(env.DB, env);

      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
        const idempotencyKey = await scopeInventoryScienceIdempotencyKey(
          rawIdempotencyKey, businessId, branchId, 'draft-pos:create', warehouseId
        );
        const nowIso = new Date().toISOString();
        const poDate = cleanText(body.as_of_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const selectedSkuIds = Array.isArray(body.sku_ids)
          ? body.sku_ids.map((s) => String(s || '').trim()).filter(Boolean)
          : undefined;

        const [procRules, taxRules, suppliersRes, skusRes] = await Promise.all([
          loadProcurementRulesForBusiness(env.DB, businessId, actorUid),
          loadTaxRateRules(env.DB),
          env.DB
            .prepare('SELECT id, name FROM ap_suppliers WHERE business_id = ? AND status = ? LIMIT 100')
            .bind(businessId, 'ACTIVE')
            .all<{ id: string; name: string }>(),
          env.DB
            .prepare(
              'SELECT id, name, cost_price_minor, tax_ty_cd FROM vendor_skus WHERE business_id = ? AND deleted_at IS NULL LIMIT 300'
            )
            .bind(businessId)
            .all<{ id: string; name: string; cost_price_minor: number; tax_ty_cd: string | null }>(),
        ]);

        const policy = resolveProcurementPolicyBundle(procRules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: poDate,
        });

        const supMap = new Map((suppliersRes.results || []).map((s) => [s.id, s]));
        const skuMap = new Map((skusRes.results || []).map((s) => [s.id, s]));
        if (selectedSkuIds?.some((skuId) => !skuMap.has(skuId))) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'Every selected SKU must belong to this business.');
        }

        let plans: ScienceDraftPoPlan[] = [];
        if (Array.isArray(body.plans) && body.plans.length > 0) {
          plans = body.plans as ScienceDraftPoPlan[];
        } else {
          const snapRes = await env.DB
            .prepare(
              `SELECT * FROM inventory_science_snapshots
               WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
                 AND suggested_order_qty > 0
                 AND supplier_id IS NOT NULL
               ORDER BY COALESCE(stockout_prob_bps, -1) DESC
               LIMIT 200`
            )
            .bind(businessId, branchId, warehouseId)
            .all<InventoryScienceSkuMetric>();
          plans = buildScienceDraftPoPlans({
            metrics: snapRes.results || [],
            branch_id: branchId,
            warehouse_id: warehouseId,
            as_of_date: poDate,
            max_lines: policy.reorder_max_draft_lines,
            selected_sku_ids: selectedSkuIds,
          });
        }

        // Validate supplier & SKU tenancy before persisting DRAFT POs
        const validatedPlans: ScienceDraftPoPlan[] = [];
        for (const p of plans) {
          const sup = supMap.get(String(p.supplier_id || '').trim());
          if (!sup) {
            throw new GuardError(
              404,
              'SUPPLIER_NOT_FOUND',
              `Supplier '${String(p.supplier_id || '')}' is not an active supplier for this business.`
            );
          }
          const cleanLines = (p.lines || [])
            .map((l) => {
              const sku = skuMap.get(String(l.sku_id || '').trim());
              if (!sku) {
                throw new GuardError(
                  404,
                  'SKU_NOT_FOUND',
                  `SKU '${String(l.sku_id || '')}' does not belong to this business.`
                );
              }
              const qty = Number(l.suggested_order_qty || 0);
              if (!Number.isFinite(qty) || qty <= 0) {
                throw new GuardError(400, 'INVALID_ORDER_QTY', 'Suggested order quantities must be positive.');
              }
              return {
                ...l,
                sku_id: sku.id,
                item_name: sku.name,
                supplier_id: sup.id,
                supplier_name: sup.name,
                unit_cost_minor: Math.max(
                  0,
                  Math.round(Number(l.unit_cost_minor ?? sku.cost_price_minor ?? 0))
                ),
                tax_ty_cd: sku.tax_ty_cd || l.tax_ty_cd || 'B',
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          if (cleanLines.length === 0) continue;
          validatedPlans.push({
            ...p,
            supplier_id: sup.id,
            supplier_name: sup.name,
            lines: cleanLines,
          });
        }

        const prior = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        const createdDraftPos: PurchaseOrderRecord[] = [];
        const stmts: D1Statement[] = [];

        for (let idx = 0; idx < validatedPlans.length; idx++) {
          const plan = validatedPlans[idx];
          const poCalc = computePurchaseOrderLines({
            poDate,
            taxRules,
            lines: plan.lines.map((l) => ({
              sku_id: l.sku_id,
              item_name: l.item_name,
              qty_ordered: l.suggested_order_qty,
              unit_cost_minor: l.unit_cost_minor,
              tax_ty_cd: l.tax_ty_cd,
              tax_inclusive: false,
            })),
          });
          const approvalReq = evaluatePoApprovalRequirement({
            po_total_minor: poCalc.total_minor,
            source_mode: 'REORDER_DRAFT',
            policy,
          });

          const poId = nextId('po');
          const poNo = `${makeDocNo('PO-SCI', poDate)}-${idx + 1}`;
          const poIdemKey = `${idempotencyKey}_sci_${idx + 1}`;
          const rationaleNote =
            cleanText(plan.rationale_summary, 280) ||
            `Drafted from Inventory Science by ${actorUid}; requires human approval before issuance.`;

          const poObj: PurchaseOrderRecord = {
            id: poId,
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            warehouse_id: warehouseId,
            po_no: poNo,
            supplier_id: plan.supplier_id,
            supplier_name: plan.supplier_name,
            requisition_id: null,
            source_mode: 'REORDER_DRAFT',
            po_date: poDate,
            expected_delivery_date: plan.expected_delivery_date || poDate,
            status: 'DRAFT', // Strictly DRAFT: human must review, submit, and approve
            required_approvals: Math.max(1, approvalReq.required_approvals),
            approval_count: 0,
            approval_id: null,
            approver_uids_json: '[]',
            currency: 'KES',
            fx_rate: 1,
            subtotal_minor: poCalc.subtotal_minor,
            tax_minor: poCalc.tax_minor,
            total_minor: poCalc.total_minor,
            received_value_minor: 0,
            billed_value_minor: 0,
            notes: `${rationaleNote} (Requested by ${actorUid})`,
            created_by: 'system:inventory_science',
            idempotency_key: poIdemKey,
            created_at: nowIso,
            updated_at: nowIso,
          };

          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO purchase_orders (
                  id, business_id, legal_entity_id, branch_id, warehouse_id, po_no,
                  supplier_id, supplier_name, requisition_id, source_mode, po_date,
                  expected_delivery_date, status, required_approvals, approval_count,
                  approver_uids_json, currency, fx_rate, subtotal_minor, tax_minor, total_minor,
                  received_value_minor, billed_value_minor, notes, created_by,
                  idempotency_key, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'REORDER_DRAFT', ?, ?, 'DRAFT', ?, 0, '[]', 'KES', 1, ?, ?, ?, 0, 0, ?, 'system:inventory_science', ?, ?, ?)`
              )
              .bind(
                poObj.id,
                poObj.business_id,
                poObj.legal_entity_id,
                poObj.branch_id,
                poObj.warehouse_id,
                poObj.po_no,
                poObj.supplier_id,
                poObj.supplier_name,
                poObj.po_date,
                poObj.expected_delivery_date,
                poObj.required_approvals,
                poObj.subtotal_minor,
                poObj.tax_minor,
                poObj.total_minor,
                poObj.notes,
                poIdemKey,
                nowIso,
                nowIso
              )
          );

          const poLines: PurchaseOrderLineRecord[] = poCalc.lines.map((ln) => {
            const lineId = nextId('pol');
            stmts.push(
              env.DB
                .prepare(
                  `INSERT INTO purchase_order_lines (
                    id, po_id, business_id, line_no, sku_id, item_name,
                    qty_ordered, qty_received, qty_rejected, qty_billed,
                    unit_cost_minor, tax_ty_cd, tax_inclusive, tax_rate_bps,
                    taxable_minor, tax_minor, line_total_minor, created_at, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .bind(
                  lineId,
                  poId,
                  businessId,
                  ln.line_no,
                  ln.sku_id,
                  ln.item_name,
                  ln.qty_ordered,
                  ln.unit_cost_minor,
                  ln.tax_ty_cd,
                  ln.tax_inclusive ? 1 : 0,
                  ln.tax_rate_bps,
                  ln.taxable_minor,
                  ln.tax_minor,
                  ln.line_total_minor,
                  nowIso,
                  nowIso
                )
            );
            return {
              id: lineId,
              po_id: poId,
              business_id: businessId,
              line_no: ln.line_no,
              sku_id: ln.sku_id,
              item_name: ln.item_name,
              qty_ordered: ln.qty_ordered,
              qty_received: 0,
              qty_rejected: 0,
              qty_billed: 0,
              unit_cost_minor: ln.unit_cost_minor,
              tax_ty_cd: ln.tax_ty_cd,
              tax_inclusive: ln.tax_inclusive ? 1 : 0,
              tax_rate_bps: ln.tax_rate_bps,
              taxable_minor: ln.taxable_minor,
              tax_minor: ln.tax_minor,
              line_total_minor: ln.line_total_minor,
              created_at: nowIso,
              updated_at: nowIso,
            };
          });

          poObj.lines = poLines;
          createdDraftPos.push(poObj);
        }

        const payload = {
          ok: true,
          business_id: businessId,
          drafted_count: createdDraftPos.length,
          purchase_orders: createdDraftPos,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'purchase_orders',
            `science_${branchId}_${warehouseId}`,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);

        if (createdDraftPos.length > 0) {
          await appendAuditEventD1(env.DB, {
            businessId,
            branchId,
            actorUid,
            actorRole: ctx.role,
            eventType: 'inventory_science.reorder.draft_pos',
            entityType: 'purchase_order',
            entityId: createdDraftPos[0].id,
            payload: {
              summary: `Generated ${createdDraftPos.length} DRAFT PO(s) from Inventory Science (human approval pending)`,
            },
          });
        }

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof ProcurementDomainError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        rethrowDomainError(err);
      }
    });
  },
};
