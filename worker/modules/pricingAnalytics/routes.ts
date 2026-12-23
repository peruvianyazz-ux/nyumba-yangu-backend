import {
  PRICING_ANALYTICS_RULE_DEFAULTS,
  resolvePricingAnalyticsPolicyBundle,
} from '../../../src/shared/pricingCustomerAnalytics/engine.ts';
import type {
  BasketTotalsRow,
  ConfidenceLevel,
  CustomerSnapshotInputRow,
  DailySkuPricePointRow,
  PricingAnalyticsRuleKey,
  PricingAnalyticsRuleRecord,
  PricingAnalyticsRuleUnit,
  PricingCustomerDatasetInput,
  PricingDecisionRecord,
  PricingSkuCatalogInput,
  PricingSuggestionType,
  PromotionInputRow,
  SkuBasketCountRow,
  SkuBasketPairRow,
  SkuBundleRecord,
} from '../../../src/shared/pricingCustomerAnalytics/types.ts';
import type { DailySkuBranchSummaryRow } from '../../../src/shared/analytics/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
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
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';
import type { WorkerModule } from '../registry.ts';

const RULE_UNIT_MAP: Record<PricingAnalyticsRuleKey, PricingAnalyticsRuleUnit> = Object.fromEntries(
  PRICING_ANALYTICS_RULE_DEFAULTS.map((r) => [r.key, r.unit])
) as Record<PricingAnalyticsRuleKey, PricingAnalyticsRuleUnit>;

const VALID_RULE_KEYS = new Set<PricingAnalyticsRuleKey>(
  PRICING_ANALYTICS_RULE_DEFAULTS.map((r) => r.key)
);

const VALID_CONFIDENCE = new Set<ConfidenceLevel>(['LOW', 'MEDIUM', 'HIGH']);
const VALID_SUGGESTION_TYPES = new Set<PricingSuggestionType>([
  'PRICE_CHANGE',
  'PROMO_ADJUST',
  'BUNDLE_CREATE',
  'CUSTOMER_ACTION',
]);

function resolvePricingBranchScope(ctx: Parameters<typeof resolveConsolidatedOrBranchScope>[0], requested: unknown): string {
  const scope = resolveConsolidatedOrBranchScope(
    ctx,
    typeof requested === 'string' ? requested : undefined,
    { allowStar: true }
  );
  return scope === '__consolidated__' ? '*' : scope;
}

async function scopePricingIdempotencyKey(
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

async function ensurePricingAnalyticsSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'pricing_analytics',
    requiredTables: [
      'pricing_analytics_rules',
      'daily_sku_price_points',
      'sku_basket_pairs',
      'sku_basket_sku_counts',
      'pricing_basket_totals',
      'customer_analytics_snapshots',
      'pricing_analytics_applied_tx',
      'sku_bundles',
      'pricing_suggestion_decisions',
    ],
    localBootstrap: async (targetDb) => {
      const ddls = [
    `CREATE TABLE IF NOT EXISTS pricing_analytics_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL,
      value_int INTEGER NOT NULL CHECK (value_int >= 0),
      unit TEXT NOT NULL CHECK (unit IN ('count', 'bps', 'x100', 'days', 'minor')),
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
    )`,
    `CREATE INDEX IF NOT EXISTS idx_pricing_analytics_rules_lookup
      ON pricing_analytics_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS daily_sku_price_points (
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      business_date TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      sku_name TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      unit_price_minor INTEGER NOT NULL DEFAULT 0,
      qty_sold REAL NOT NULL DEFAULT 0,
      revenue_minor INTEGER NOT NULL DEFAULT 0,
      cogs_minor INTEGER NOT NULL DEFAULT 0,
      discount_minor INTEGER NOT NULL DEFAULT 0,
      promo_qty REAL NOT NULL DEFAULT 0,
      regular_qty REAL NOT NULL DEFAULT 0,
      tx_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, branch_id, business_date, sku_id, unit_price_minor)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_daily_sku_price_pts_lookup
      ON daily_sku_price_points (business_id, business_date DESC, sku_id)`,
    `CREATE TABLE IF NOT EXISTS sku_basket_pairs (
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      sku_a_id TEXT NOT NULL,
      sku_a_name TEXT NOT NULL DEFAULT '',
      sku_b_id TEXT NOT NULL,
      sku_b_name TEXT NOT NULL DEFAULT '',
      co_tx_count INTEGER NOT NULL DEFAULT 0,
      combined_revenue_minor INTEGER NOT NULL DEFAULT 0,
      combined_cogs_minor INTEGER NOT NULL DEFAULT 0,
      combined_margin_minor INTEGER NOT NULL DEFAULT 0,
      last_seen_date TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, branch_id, sku_a_id, sku_b_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sku_basket_pairs_rank
      ON sku_basket_pairs (business_id, co_tx_count DESC, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS sku_basket_sku_counts (
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      sku_id TEXT NOT NULL,
      sku_name TEXT NOT NULL DEFAULT '',
      basket_tx_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, branch_id, sku_id)
    )`,
    `CREATE TABLE IF NOT EXISTS pricing_basket_totals (
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      total_baskets INTEGER NOT NULL DEFAULT 0,
      multi_item_baskets INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, branch_id)
    )`,
    `CREATE TABLE IF NOT EXISTS customer_analytics_snapshots (
      business_id TEXT NOT NULL,
      customer_key TEXT NOT NULL,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT,
      branch_id TEXT NOT NULL DEFAULT 'main',
      order_count INTEGER NOT NULL DEFAULT 0,
      rebook_count INTEGER NOT NULL DEFAULT 0,
      lifetime_revenue_minor INTEGER NOT NULL DEFAULT 0,
      lifetime_cogs_minor INTEGER NOT NULL DEFAULT 0,
      lifetime_margin_minor INTEGER NOT NULL DEFAULT 0,
      discount_received_minor INTEGER NOT NULL DEFAULT 0,
      first_purchase_date TEXT NOT NULL,
      last_purchase_date TEXT NOT NULL,
      avg_days_between_orders REAL,
      active_contract_mrr_minor INTEGER NOT NULL DEFAULT 0,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, customer_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_customer_analytics_snap_rev
      ON customer_analytics_snapshots (business_id, lifetime_revenue_minor DESC, last_purchase_date DESC)`,
    `CREATE TABLE IF NOT EXISTS pricing_analytics_applied_tx (
      business_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      business_date TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (business_id, source_type, source_id)
    )`,
    `CREATE TABLE IF NOT EXISTS sku_bundles (
      id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      bundle_code TEXT NOT NULL,
      bundle_name TEXT NOT NULL,
      sku_ids_json TEXT NOT NULL,
      sku_names_json TEXT NOT NULL,
      regular_total_minor INTEGER NOT NULL DEFAULT 0,
      bundle_price_minor INTEGER NOT NULL DEFAULT 0,
      discount_bps INTEGER NOT NULL DEFAULT 0,
      estimated_margin_minor INTEGER NOT NULL DEFAULT 0,
      source_decision_id TEXT,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, id)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_sku_bundles_code
      ON sku_bundles (business_id, bundle_code)`,
    `CREATE TABLE IF NOT EXISTS pricing_suggestion_decisions (
      id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      suggestion_type TEXT NOT NULL CHECK (
        suggestion_type IN ('PRICE_CHANGE', 'PROMO_ADJUST', 'BUNDLE_CREATE', 'CUSTOMER_ACTION')
      ),
      target_id TEXT NOT NULL,
      target_label TEXT NOT NULL,
      action_taken TEXT NOT NULL CHECK (action_taken IN ('APPLIED', 'DISMISSED')),
      previous_value_json TEXT NOT NULL,
      applied_value_json TEXT NOT NULL,
      data_used_json TEXT NOT NULL,
      confidence_level TEXT NOT NULL CHECK (confidence_level IN ('LOW', 'MEDIUM', 'HIGH')),
      note TEXT,
      applied_by_uid TEXT NOT NULL,
      applied_by_name TEXT,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (business_id, id)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_decisions_idem
      ON pricing_suggestion_decisions (business_id, idempotency_key)`,
      `CREATE INDEX IF NOT EXISTS idx_pricing_decisions_lookup
        ON pricing_suggestion_decisions (business_id, created_at DESC)`,
      ];
      for (const sql of ddls) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

async function ensureDefaultPricingAnalyticsRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<PricingAnalyticsRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM pricing_analytics_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<PricingAnalyticsRuleRecord>()
    .catch(() => ({ results: [] as PricingAnalyticsRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = PRICING_ANALYTICS_RULE_DEFAULTS.map((def) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO pricing_analytics_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `par_${def.key.toLowerCase()}_${businessId}`,
        businessId,
        def.key,
        def.value_int,
        def.unit,
        def.note,
        actorUid,
        nowIso,
        nowIso
      )
  );
  await runBatches(db, stmts);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM pricing_analytics_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<PricingAnalyticsRuleRecord>()
    .catch(() => ({ results: [] as PricingAnalyticsRuleRecord[] }));

  return reloaded.results || [];
}

function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

function sanitizeIsoDate(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function deriveCustomerKey(opts: {
  customerId?: string | null;
  customerPhone?: string | null;
  customerName?: string | null;
}): { key: string; name: string; phone: string | null; customerId: string | null } | null {
  const cid = cleanText(opts.customerId, 80);
  const phone = cleanText(opts.customerPhone, 32)?.replace(/\s+/g, '') || null;
  const name = cleanText(opts.customerName, 100);

  if (cid) {
    return {
      key: `id:${cid}`,
      customerId: cid,
      name: name || cid,
      phone,
    };
  }
  if (phone && phone.length >= 7) {
    return {
      key: `ph:${phone.toLowerCase()}`,
      customerId: null,
      name: name || phone,
      phone,
    };
  }
  if (name && !/^(walk[\s-]*in|cash customer|guest|customer|anonymous)$/i.test(name)) {
    return {
      key: `nm:${name.toLowerCase()}`,
      customerId: null,
      name,
      phone: null,
    };
  }
  return null;
}

function diffDaysSafe(earlierIso: string, laterIso: string): number {
  const t1 = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00.000Z`);
  const t2 = Date.parse(`${laterIso.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

export const pricingAnalyticsModule: WorkerModule = {
  name: 'pricingAnalytics',
  register(router) {
    // -------------------------------------------------------------------------
    // GET /api/v2/pricing-analytics/rules
    // -------------------------------------------------------------------------
    router.get('/api/v2/pricing-analytics/rules', async ({ request, env, url }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolvePricingBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const asOfDate = sanitizeIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());

      const rulesRes = branchId === '*'
        ? await env.DB.prepare(
            `SELECT id, business_id, branch_id, rule_key, value_int, unit,
                    effective_from, effective_to, verification_status, active, note,
                    created_by, created_at, updated_at
             FROM pricing_analytics_rules
             WHERE business_id = ?
             ORDER BY effective_from DESC, rule_key ASC
             LIMIT 100`
          ).bind(businessId).all<PricingAnalyticsRuleRecord>()
        : await env.DB.prepare(
            `SELECT id, business_id, branch_id, rule_key, value_int, unit,
                    effective_from, effective_to, verification_status, active, note,
                    created_by, created_at, updated_at
             FROM pricing_analytics_rules
             WHERE business_id = ? AND branch_id IN ('*', ?)
             ORDER BY effective_from DESC, rule_key ASC
             LIMIT 100`
          ).bind(businessId, branchId).all<PricingAnalyticsRuleRecord>();
      const rules = branchId === '*'
        ? (rulesRes.results || []).length > 0
          ? rulesRes.results || []
          : await ensureDefaultPricingAnalyticsRulesSeeded(env.DB, businessId, effectiveActorUid(ctx))
        : rulesRes.results || [];
      const policy = resolvePricingAnalyticsPolicyBundle(rules, { branchId, asOfDate });
      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId, rules, policy });
    });

    // -------------------------------------------------------------------------
    // POST /api/v2/pricing-analytics/rules (effective-dated rule upsert)
    // -------------------------------------------------------------------------
    router.post('/api/v2/pricing-analytics/rules', async ({ request, env }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const ruleKeyRaw = String(body.rule_key || '').trim().toUpperCase() as PricingAnalyticsRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKeyRaw)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported pricing analytics rule_key.');
      }

      const branchId = resolvePricingBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);

      const valueInt = Math.round(Number(body.value_int));
      if (!Number.isFinite(valueInt) || valueInt < 0) {
        throw new GuardError(400, 'INVALID_VALUE', 'value_int must be a non-negative integer.');
      }

      const effectiveFrom = sanitizeIsoDate(body.effective_from, todayIsoDate());
      const idemKey = await scopePricingIdempotencyKey(
        rawIdemKey, businessId, branchId, 'rules:upsert', `${ruleKeyRaw}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, replayed: true });
      const effectiveTo = body.effective_to ? sanitizeIsoDate(body.effective_to, effectiveFrom) : null;
      if (effectiveTo && effectiveTo < effectiveFrom) {
        throw new GuardError(400, 'INVALID_DATES', 'effective_to cannot precede effective_from.');
      }
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 280);
      const unit = RULE_UNIT_MAP[ruleKeyRaw];
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const ruleId = nextId('par');

      await env.DB.prepare(
        `INSERT INTO pricing_analytics_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = 1,
          note = COALESCE(excluded.note, pricing_analytics_rules.note),
          updated_at = excluded.updated_at`
      )
        .bind(
          ruleId,
          businessId,
          branchId,
          ruleKeyRaw,
          valueInt,
          unit,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          note,
          actorUid,
          nowIso,
          nowIso
        )
        .run();

      const allRules = await ensureDefaultPricingAnalyticsRulesSeeded(env.DB, businessId, actorUid);
      const rules = branchId === '*'
        ? allRules
        : allRules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
      const saved =
        rules.find(
          (r) =>
            r.branch_id === branchId &&
            r.rule_key === ruleKeyRaw &&
            r.effective_from === effectiveFrom
        ) || rules[0];

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'PRICING_ANALYTICS_RULE_UPSERTED',
        entityType: 'pricing_analytics_rule',
        entityId: saved?.id || ruleId,
        actorUid,
        actorRole: ctx.role,
        payload: {
          rule_key: ruleKeyRaw,
          branch_id: branchId,
          value_int: valueInt,
          effective_from: effectiveFrom,
          verification_status: verificationStatus,
        },
        createdAt: nowIso,
      });

      const response = { ok: true as const, rule: saved, rules };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'pricing_analytics_rules',
          saved?.id || ruleId,
          response,
          nowIso
        ),
      ]);
      return jsonResponse(response);
    });

    // -------------------------------------------------------------------------
    // POST /api/v2/pricing-analytics/refresh
    // Bounded incremental catch-up: processes up to max_tx un-applied sales &
    // commerce orders into daily price points, basket pairs & customer snapshots.
    // -------------------------------------------------------------------------
    router.post('/api/v2/pricing-analytics/refresh', async ({ request, env }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedScope = resolvePricingBranchScope(ctx, body.branch_id);
      if (requestedScope !== '*') {
        throw new GuardError(
          403,
          'CONSOLIDATED_SCOPE_REQUIRED',
          'Pricing analytics refresh processes business-wide sales and orders and requires consolidated scope.'
        );
      }
      requirePermission(ctx, 'reports.view');
      const idemKey = await scopePricingIdempotencyKey(rawIdemKey, businessId, '*', 'refresh');
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, replayed: true });

      const maxTx = Math.max(5, Math.min(40, Math.round(Number(body.max_tx) || 30)));
      const actorUid = effectiveActorUid(ctx);
      await ensureDefaultPricingAnalyticsRulesSeeded(env.DB, businessId, actorUid);

      const nowIso = new Date().toISOString();

      // 1. Fetch SKU catalog metadata (bounded) + un-applied POS sales & Commerce orders
      const [skusRes, posSalesRes, commOrdersRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, branch_id, name, category, cost_price_minor, sell_price_minor, promo_price_minor
           FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL
           LIMIT 300`
        )
          .bind(businessId)
          .all<{
            id: string;
            branch_id: string;
            name: string;
            category: string;
            cost_price_minor: number;
            sell_price_minor: number;
            promo_price_minor: number | null;
          }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT vs.id, vs.branch_id, vs.sale_date, vs.discount_amount_minor,
                  vs.total_minor, vs.profit_minor, vs.customer_name, vs.customer_phone
           FROM vendor_sales vs
           LEFT JOIN pricing_analytics_applied_tx pat
             ON pat.business_id = vs.business_id
            AND pat.source_type = 'POS_SALE'
            AND pat.source_id = vs.id
           WHERE vs.business_id = ?
             AND vs.deleted_at IS NULL
             AND vs.rcpt_ty_cd = 'S'
             AND pat.source_id IS NULL
           ORDER BY vs.sale_date DESC, vs.updated_at DESC
           LIMIT ?`
        )
          .bind(businessId, maxTx)
          .all<{
            id: string;
            branch_id: string;
            sale_date: string;
            discount_amount_minor: number;
            total_minor: number;
            profit_minor: number;
            customer_name: string | null;
            customer_phone: string | null;
          }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT co.id, co.branch_id, co.order_date, co.customer_id, co.customer_name,
                  co.promo_discount_minor, co.coupon_discount_minor, co.tier_discount_minor,
                  co.total_minor, co.cogs_minor, co.gross_margin_minor
           FROM commerce_orders co
           LEFT JOIN pricing_analytics_applied_tx pat
             ON pat.business_id = co.business_id
            AND pat.source_type = 'COMMERCE_ORDER'
            AND pat.source_id = co.id
           WHERE co.business_id = ?
             AND co.status IN ('CONFIRMED', 'COMPLETED')
             AND pat.source_id IS NULL
           ORDER BY co.order_date DESC, co.created_at DESC
           LIMIT ?`
        )
          .bind(businessId, maxTx)
          .all<{
            id: string;
            branch_id: string;
            order_date: string;
            customer_id: string | null;
            customer_name: string | null;
            promo_discount_minor: number;
            coupon_discount_minor: number;
            tier_discount_minor: number;
            total_minor: number;
            cogs_minor: number;
            gross_margin_minor: number;
          }>()
          .catch(() => ({ results: [] })),
      ]);

      const skuMeta = new Map<
        string,
        { name: string; category: string; cost: number; sell: number; promo: number | null }
      >();
      for (const s of skusRes.results || []) {
        skuMeta.set(s.id, {
          name: s.name || s.id,
          category: s.category || 'General',
          cost: Math.max(0, Number(s.cost_price_minor) || 0),
          sell: Math.max(0, Number(s.sell_price_minor) || 0),
          promo: s.promo_price_minor != null ? Number(s.promo_price_minor) : null,
        });
      }

      const posSales = posSalesRes.results || [];
      const commOrders = commOrdersRes.results || [];

      const posLineMap = new Map<
        string,
        Array<{
          sku_id: string;
          sku_name: string;
          qty: number;
          unit_price_minor: number;
          catalog_unit_price_minor: number | null;
          discount_amount_minor: number;
          cost_price_minor: number;
          total_minor: number;
          profit_minor: number;
        }>
      >();

      if (posSales.length > 0) {
        const placeholders = posSales.map(() => '?').join(', ');
        const linesRes = await env.DB.prepare(
          `SELECT sale_id, sku_id, sku_name, qty, unit_price_minor, catalog_unit_price_minor,
                  discount_amount_minor, cost_price_minor, total_minor, profit_minor
           FROM vendor_sale_lines
           WHERE business_id = ? AND deleted_at IS NULL AND sale_id IN (${placeholders})`
        )
          .bind(businessId, ...posSales.map((s) => s.id))
          .all<{
            sale_id: string;
            sku_id: string;
            sku_name: string;
            qty: number;
            unit_price_minor: number;
            catalog_unit_price_minor: number | null;
            discount_amount_minor: number;
            cost_price_minor: number;
            total_minor: number;
            profit_minor: number;
          }>()
          .catch(() => ({ results: [] }));

        for (const l of linesRes.results || []) {
          const arr = posLineMap.get(l.sale_id) || [];
          arr.push(l);
          posLineMap.set(l.sale_id, arr);
        }
      }

      const commLineMap = new Map<
        string,
        Array<{
          sku_id: string;
          sku_name: string;
          category: string;
          qty: number;
          base_unit_price_minor: number;
          resolved_unit_price_minor: number;
          promo_discount_minor: number;
          tier_discount_minor: number;
          total_minor: number;
          cogs_minor: number;
          pricing_source: string;
        }>
      >();

      if (commOrders.length > 0) {
        const placeholders = commOrders.map(() => '?').join(', ');
        const linesRes = await env.DB.prepare(
          `SELECT order_id, sku_id, sku_name, category, qty, base_unit_price_minor,
                  resolved_unit_price_minor, promo_discount_minor, tier_discount_minor,
                  total_minor, cogs_minor, pricing_source
           FROM commerce_order_lines
           WHERE business_id = ? AND order_id IN (${placeholders})`
        )
          .bind(businessId, ...commOrders.map((o) => o.id))
          .all<{
            order_id: string;
            sku_id: string;
            sku_name: string;
            category: string;
            qty: number;
            base_unit_price_minor: number;
            resolved_unit_price_minor: number;
            promo_discount_minor: number;
            tier_discount_minor: number;
            total_minor: number;
            cogs_minor: number;
            pricing_source: string;
          }>()
          .catch(() => ({ results: [] }));

        for (const l of linesRes.results || []) {
          const arr = commLineMap.get(l.order_id) || [];
          arr.push(l);
          commLineMap.set(l.order_id, arr);
        }
      }

      // Accumulators
      const pricePointDeltas = new Map<
        string,
        {
          branch_id: string;
          business_date: string;
          sku_id: string;
          sku_name: string;
          category: string;
          unit_price_minor: number;
          qty_sold: number;
          revenue_minor: number;
          cogs_minor: number;
          discount_minor: number;
          promo_qty: number;
          regular_qty: number;
          tx_count: number;
        }
      >();
      const pairDeltas = new Map<
        string,
        {
          branch_id: string;
          sku_a_id: string;
          sku_a_name: string;
          sku_b_id: string;
          sku_b_name: string;
          co_tx_count: number;
          combined_revenue_minor: number;
          combined_cogs_minor: number;
          combined_margin_minor: number;
          last_seen_date: string;
        }
      >();
      const skuBasketCountDeltas = new Map<
        string,
        { branch_id: string; sku_id: string; sku_name: string; count: number }
      >();
      const basketTotalDeltas = new Map<
        string,
        { branch_id: string; total_baskets: number; multi_item_baskets: number }
      >();

      interface CustomerDelta {
        customer_key: string;
        customer_id: string | null;
        customer_name: string;
        customer_phone: string | null;
        branch_id: string;
        order_count: number;
        revenue_minor: number;
        cogs_minor: number;
        margin_minor: number;
        discount_minor: number;
        dates: string[];
      }
      const customerDeltas = new Map<string, CustomerDelta>();
      const appliedMarks: Array<{ source_type: string; source_id: string; business_date: string }> =
        [];

      const accumulateTx = (tx: {
        sourceType: 'POS_SALE' | 'COMMERCE_ORDER';
        sourceId: string;
        branchId: string;
        date: string;
        totalMinor: number;
        cogsMinor: number;
        marginMinor: number;
        discountMinor: number;
        customerId: string | null;
        customerName: string | null;
        customerPhone: string | null;
        lines: Array<{
          sku_id: string;
          sku_name: string;
          category: string;
          qty: number;
          effective_unit_price_minor: number;
          revenue_minor: number;
          cogs_minor: number;
          discount_minor: number;
          is_promo: boolean;
        }>;
      }) => {
        appliedMarks.push({
          source_type: tx.sourceType,
          source_id: tx.sourceId,
          business_date: tx.date,
        });

        const branchId = tx.branchId || 'main';
        const lineItemsBySku = new Map<
          string,
          { sku_id: string; sku_name: string; rev: number; cogs: number }
        >();

        for (const l of tx.lines) {
          if (l.qty <= 0 || l.effective_unit_price_minor <= 0) continue;
          const ppKey = `${branchId}::${tx.date}::${l.sku_id}::${l.effective_unit_price_minor}`;
          const cur = pricePointDeltas.get(ppKey) || {
            branch_id: branchId,
            business_date: tx.date,
            sku_id: l.sku_id,
            sku_name: l.sku_name,
            category: l.category,
            unit_price_minor: l.effective_unit_price_minor,
            qty_sold: 0,
            revenue_minor: 0,
            cogs_minor: 0,
            discount_minor: 0,
            promo_qty: 0,
            regular_qty: 0,
            tx_count: 0,
          };
          cur.qty_sold += l.qty;
          cur.revenue_minor += l.revenue_minor;
          cur.cogs_minor += l.cogs_minor;
          cur.discount_minor += l.discount_minor;
          cur.promo_qty += l.is_promo ? l.qty : 0;
          cur.regular_qty += l.is_promo ? 0 : l.qty;
          cur.tx_count += 1;
          pricePointDeltas.set(ppKey, cur);

          const existingSkuInBasket = lineItemsBySku.get(l.sku_id) || {
            sku_id: l.sku_id,
            sku_name: l.sku_name,
            rev: 0,
            cogs: 0,
          };
          existingSkuInBasket.rev += l.revenue_minor;
          existingSkuInBasket.cogs += l.cogs_minor;
          lineItemsBySku.set(l.sku_id, existingSkuInBasket);
        }

        const uniqueBasketSkus = Array.from(lineItemsBySku.values()).sort((a, b) =>
          a.sku_id.localeCompare(b.sku_id)
        );
        if (uniqueBasketSkus.length > 0) {
          const bt = basketTotalDeltas.get(branchId) || {
            branch_id: branchId,
            total_baskets: 0,
            multi_item_baskets: 0,
          };
          bt.total_baskets += 1;
          if (uniqueBasketSkus.length >= 2) bt.multi_item_baskets += 1;
          basketTotalDeltas.set(branchId, bt);

          for (const item of uniqueBasketSkus) {
            const scKey = `${branchId}::${item.sku_id}`;
            const sc = skuBasketCountDeltas.get(scKey) || {
              branch_id: branchId,
              sku_id: item.sku_id,
              sku_name: item.sku_name,
              count: 0,
            };
            sc.count += 1;
            skuBasketCountDeltas.set(scKey, sc);
          }

          const capped = uniqueBasketSkus.slice(0, 12);
          for (let i = 0; i < capped.length; i += 1) {
            for (let j = i + 1; j < capped.length; j += 1) {
              const a = capped[i];
              const b = capped[j];
              const pk = `${branchId}::${a.sku_id}::${b.sku_id}`;
              const pd = pairDeltas.get(pk) || {
                branch_id: branchId,
                sku_a_id: a.sku_id,
                sku_a_name: a.sku_name,
                sku_b_id: b.sku_id,
                sku_b_name: b.sku_name,
                co_tx_count: 0,
                combined_revenue_minor: 0,
                combined_cogs_minor: 0,
                combined_margin_minor: 0,
                last_seen_date: tx.date,
              };
              const combRev = a.rev + b.rev;
              const combCogs = a.cogs + b.cogs;
              pd.co_tx_count += 1;
              pd.combined_revenue_minor += combRev;
              pd.combined_cogs_minor += combCogs;
              pd.combined_margin_minor += combRev - combCogs;
              if (tx.date > pd.last_seen_date) pd.last_seen_date = tx.date;
              pairDeltas.set(pk, pd);
            }
          }
        }

        const cust = deriveCustomerKey({
          customerId: tx.customerId,
          customerPhone: tx.customerPhone,
          customerName: tx.customerName,
        });
        if (cust) {
          const cd = customerDeltas.get(cust.key) || {
            customer_key: cust.key,
            customer_id: cust.customerId,
            customer_name: cust.name,
            customer_phone: cust.phone,
            branch_id: branchId,
            order_count: 0,
            revenue_minor: 0,
            cogs_minor: 0,
            margin_minor: 0,
            discount_minor: 0,
            dates: [],
          };
          cd.order_count += 1;
          cd.revenue_minor += tx.totalMinor;
          cd.cogs_minor += tx.cogsMinor;
          cd.margin_minor += tx.marginMinor;
          cd.discount_minor += tx.discountMinor;
          cd.dates.push(tx.date);
          customerDeltas.set(cust.key, cd);
        }
      };

      for (const s of posSales) {
        const rawLines = posLineMap.get(s.id) || [];
        const lines = rawLines.map((l) => {
          const meta = skuMeta.get(l.sku_id);
          const qty = Math.max(0, Number(l.qty) || 0);
          const effPrice =
            l.unit_price_minor > 0
              ? Math.round(l.unit_price_minor)
              : qty > 0
                ? Math.round(l.total_minor / qty)
                : meta?.sell || 0;
          const catPrice =
            l.catalog_unit_price_minor && l.catalog_unit_price_minor > 0
              ? l.catalog_unit_price_minor
              : meta?.sell || effPrice;
          const cogs =
            l.cost_price_minor > 0
              ? Math.round(l.cost_price_minor * qty)
              : Math.max(0, l.total_minor - l.profit_minor);
          const isPromo =
            l.discount_amount_minor > 0 ||
            effPrice < catPrice ||
            (meta?.promo != null && effPrice <= meta.promo && meta.promo < catPrice);
          return {
            sku_id: l.sku_id,
            sku_name: l.sku_name || meta?.name || l.sku_id,
            category: meta?.category || 'General',
            qty,
            effective_unit_price_minor: effPrice,
            revenue_minor: Math.max(0, Math.round(l.total_minor)),
            cogs_minor: Math.max(0, cogs),
            discount_minor: Math.max(0, Math.round(l.discount_amount_minor)),
            is_promo: isPromo,
          };
        });
        const saleCogs = lines.reduce((sum, l) => sum + l.cogs_minor, 0);
        accumulateTx({
          sourceType: 'POS_SALE',
          sourceId: s.id,
          branchId: s.branch_id || 'main',
          date: s.sale_date.slice(0, 10),
          totalMinor: Math.max(0, Math.round(s.total_minor)),
          cogsMinor: saleCogs,
          marginMinor: Math.round(s.profit_minor || s.total_minor - saleCogs),
          discountMinor: Math.max(0, Math.round(s.discount_amount_minor)),
          customerId: null,
          customerName: s.customer_name,
          customerPhone: s.customer_phone,
          lines,
        });
      }

      for (const o of commOrders) {
        const rawLines = commLineMap.get(o.id) || [];
        const lines = rawLines.map((l) => {
          const meta = skuMeta.get(l.sku_id);
          const qty = Math.max(0, Number(l.qty) || 0);
          const effPrice =
            l.resolved_unit_price_minor > 0
              ? Math.round(l.resolved_unit_price_minor)
              : l.base_unit_price_minor > 0
                ? Math.round(l.base_unit_price_minor)
                : meta?.sell || 0;
          const disc = Math.max(0, Math.round(l.promo_discount_minor + l.tier_discount_minor));
          const isPromo =
            disc > 0 ||
            l.pricing_source === 'PROMO' ||
            (l.base_unit_price_minor > 0 && effPrice < l.base_unit_price_minor);
          return {
            sku_id: l.sku_id,
            sku_name: l.sku_name || meta?.name || l.sku_id,
            category: l.category || meta?.category || 'General',
            qty,
            effective_unit_price_minor: effPrice,
            revenue_minor: Math.max(0, Math.round(l.total_minor)),
            cogs_minor: Math.max(0, Math.round(l.cogs_minor)),
            discount_minor: disc,
            is_promo: isPromo,
          };
        });
        accumulateTx({
          sourceType: 'COMMERCE_ORDER',
          sourceId: o.id,
          branchId: o.branch_id || 'main',
          date: o.order_date.slice(0, 10),
          totalMinor: Math.max(0, Math.round(o.total_minor)),
          cogsMinor: Math.max(0, Math.round(o.cogs_minor)),
          marginMinor: Math.round(o.gross_margin_minor || o.total_minor - o.cogs_minor),
          discountMinor: Math.max(
            0,
            Math.round(o.promo_discount_minor + o.coupon_discount_minor + o.tier_discount_minor)
          ),
          customerId: o.customer_id,
          customerName: o.customer_name,
          customerPhone: null,
          lines,
        });
      }

      const stmts: D1Statement[] = [];

      for (const pp of pricePointDeltas.values()) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO daily_sku_price_points (
              business_id, branch_id, business_date, sku_id, sku_name, category,
              unit_price_minor, qty_sold, revenue_minor, cogs_minor, discount_minor,
              promo_qty, regular_qty, tx_count, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, business_date, sku_id, unit_price_minor) DO UPDATE SET
              sku_name = excluded.sku_name,
              category = excluded.category,
              qty_sold = daily_sku_price_points.qty_sold + excluded.qty_sold,
              revenue_minor = daily_sku_price_points.revenue_minor + excluded.revenue_minor,
              cogs_minor = daily_sku_price_points.cogs_minor + excluded.cogs_minor,
              discount_minor = daily_sku_price_points.discount_minor + excluded.discount_minor,
              promo_qty = daily_sku_price_points.promo_qty + excluded.promo_qty,
              regular_qty = daily_sku_price_points.regular_qty + excluded.regular_qty,
              tx_count = daily_sku_price_points.tx_count + excluded.tx_count,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            pp.branch_id,
            pp.business_date,
            pp.sku_id,
            pp.sku_name,
            pp.category,
            pp.unit_price_minor,
            pp.qty_sold,
            pp.revenue_minor,
            pp.cogs_minor,
            pp.discount_minor,
            pp.promo_qty,
            pp.regular_qty,
            pp.tx_count,
            nowIso
          )
        );
      }

      for (const pd of pairDeltas.values()) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO sku_basket_pairs (
              business_id, branch_id, sku_a_id, sku_a_name, sku_b_id, sku_b_name,
              co_tx_count, combined_revenue_minor, combined_cogs_minor, combined_margin_minor,
              last_seen_date, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, sku_a_id, sku_b_id) DO UPDATE SET
              sku_a_name = excluded.sku_a_name,
              sku_b_name = excluded.sku_b_name,
              co_tx_count = sku_basket_pairs.co_tx_count + excluded.co_tx_count,
              combined_revenue_minor = sku_basket_pairs.combined_revenue_minor + excluded.combined_revenue_minor,
              combined_cogs_minor = sku_basket_pairs.combined_cogs_minor + excluded.combined_cogs_minor,
              combined_margin_minor = sku_basket_pairs.combined_margin_minor + excluded.combined_margin_minor,
              last_seen_date = CASE
                WHEN excluded.last_seen_date > sku_basket_pairs.last_seen_date THEN excluded.last_seen_date
                ELSE sku_basket_pairs.last_seen_date
              END,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            pd.branch_id,
            pd.sku_a_id,
            pd.sku_a_name,
            pd.sku_b_id,
            pd.sku_b_name,
            pd.co_tx_count,
            pd.combined_revenue_minor,
            pd.combined_cogs_minor,
            pd.combined_margin_minor,
            pd.last_seen_date,
            nowIso
          )
        );
      }

      for (const sc of skuBasketCountDeltas.values()) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO sku_basket_sku_counts (
              business_id, branch_id, sku_id, sku_name, basket_tx_count, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, sku_id) DO UPDATE SET
              sku_name = excluded.sku_name,
              basket_tx_count = sku_basket_sku_counts.basket_tx_count + excluded.basket_tx_count,
              updated_at = excluded.updated_at`
          ).bind(businessId, sc.branch_id, sc.sku_id, sc.sku_name, sc.count, nowIso)
        );
      }

      for (const bt of basketTotalDeltas.values()) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO pricing_basket_totals (
              business_id, branch_id, total_baskets, multi_item_baskets, updated_at
            ) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id) DO UPDATE SET
              total_baskets = pricing_basket_totals.total_baskets + excluded.total_baskets,
              multi_item_baskets = pricing_basket_totals.multi_item_baskets + excluded.multi_item_baskets,
              updated_at = excluded.updated_at`
          ).bind(businessId, bt.branch_id, bt.total_baskets, bt.multi_item_baskets, nowIso)
        );
      }

      // Customer snapshot merges (fetch existing only for keys in this batch)
      const custKeys = Array.from(customerDeltas.keys());
      const existingCustMap = new Map<
        string,
        { order_count: number; first_purchase_date: string; last_purchase_date: string }
      >();
      if (custKeys.length > 0) {
        const ph = custKeys.map(() => '?').join(', ');
        const existCustRes = await env.DB.prepare(
          `SELECT customer_key, order_count, first_purchase_date, last_purchase_date
           FROM customer_analytics_snapshots
           WHERE business_id = ? AND customer_key IN (${ph})`
        )
          .bind(businessId, ...custKeys)
          .all<{
            customer_key: string;
            order_count: number;
            first_purchase_date: string;
            last_purchase_date: string;
          }>()
          .catch(() => ({ results: [] }));
        for (const row of existCustRes.results || []) {
          existingCustMap.set(row.customer_key, row);
        }
      }

      for (const cd of customerDeltas.values()) {
        const sortedDates = [...cd.dates].sort();
        const batchMin = sortedDates[0] || todayIsoDate();
        const batchMax = sortedDates[sortedDates.length - 1] || todayIsoDate();
        const prev = existingCustMap.get(cd.customer_key);

        const totalOrders = (prev?.order_count || 0) + cd.order_count;
        const firstDate = prev?.first_purchase_date
          ? prev.first_purchase_date < batchMin
            ? prev.first_purchase_date
            : batchMin
          : batchMin;
        const lastDate = prev?.last_purchase_date
          ? prev.last_purchase_date > batchMax
            ? prev.last_purchase_date
            : batchMax
          : batchMax;
        const rebookCount = Math.max(0, totalOrders - 1);
        const span = diffDaysSafe(firstDate, lastDate);
        const avgGap = totalOrders > 1 && span > 0 ? Math.round((span / (totalOrders - 1)) * 100) / 100 : null;

        stmts.push(
          env.DB.prepare(
            `INSERT INTO customer_analytics_snapshots (
              business_id, customer_key, customer_id, customer_name, customer_phone, branch_id,
              order_count, rebook_count, lifetime_revenue_minor, lifetime_cogs_minor,
              lifetime_margin_minor, discount_received_minor, first_purchase_date,
              last_purchase_date, avg_days_between_orders, active_contract_mrr_minor,
              loyalty_points, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
            ON CONFLICT(business_id, customer_key) DO UPDATE SET
              customer_id = COALESCE(excluded.customer_id, customer_analytics_snapshots.customer_id),
              customer_name = excluded.customer_name,
              customer_phone = COALESCE(excluded.customer_phone, customer_analytics_snapshots.customer_phone),
              order_count = customer_analytics_snapshots.order_count + excluded.order_count,
              rebook_count = MAX(0, (customer_analytics_snapshots.order_count + excluded.order_count) - 1),
              lifetime_revenue_minor = customer_analytics_snapshots.lifetime_revenue_minor + excluded.lifetime_revenue_minor,
              lifetime_cogs_minor = customer_analytics_snapshots.lifetime_cogs_minor + excluded.lifetime_cogs_minor,
              lifetime_margin_minor = customer_analytics_snapshots.lifetime_margin_minor + excluded.lifetime_margin_minor,
              discount_received_minor = customer_analytics_snapshots.discount_received_minor + excluded.discount_received_minor,
              first_purchase_date = excluded.first_purchase_date,
              last_purchase_date = excluded.last_purchase_date,
              avg_days_between_orders = excluded.avg_days_between_orders,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            cd.customer_key,
            cd.customer_id,
            cd.customer_name,
            cd.customer_phone,
            cd.branch_id,
            cd.order_count,
            rebookCount,
            cd.revenue_minor,
            cd.cogs_minor,
            cd.margin_minor,
            cd.discount_minor,
            firstDate,
            lastDate,
            avgGap,
            nowIso
          )
        );
      }

      for (const mk of appliedMarks) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO pricing_analytics_applied_tx (
              business_id, source_type, source_id, business_date, applied_at
            ) VALUES (?, ?, ?, ?, ?)`
          ).bind(businessId, mk.source_type, mk.source_id, mk.business_date, nowIso)
        );
      }

      await runBatches(env.DB, stmts);

      const response = {
        ok: true as const,
        business_id: businessId,
        pos_sales_processed: posSales.length,
        commerce_orders_processed: commOrders.length,
        price_buckets_updated: pricePointDeltas.size,
        basket_pairs_updated: pairDeltas.size,
        customers_updated: customerDeltas.size,
        refreshed_at: nowIso,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'pricing_analytics_applied_tx',
          nowIso,
          response,
          nowIso
        ),
      ]);
      return jsonResponse(response);
    });

    // -------------------------------------------------------------------------
    // GET /api/v2/pricing-analytics/inputs
    // Bounded D1 reads only — all heavy statistical maths run in the client Web Worker.
    // -------------------------------------------------------------------------
    router.get('/api/v2/pricing-analytics/inputs', async ({ request, env, url }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolvePricingBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const asOfDate = sanitizeIsoDate(url.searchParams.get('to_date'), todayIsoDate());

      const actorUid = effectiveActorUid(ctx);
      const rulesRes = branchId === '*'
        ? await env.DB.prepare(
            `SELECT id, business_id, branch_id, rule_key, value_int, unit,
                    effective_from, effective_to, verification_status, active, note,
                    created_by, created_at, updated_at
             FROM pricing_analytics_rules
             WHERE business_id = ?
             ORDER BY effective_from DESC, rule_key ASC
             LIMIT 100`
          ).bind(businessId).all<PricingAnalyticsRuleRecord>()
        : await env.DB.prepare(
            `SELECT id, business_id, branch_id, rule_key, value_int, unit,
                    effective_from, effective_to, verification_status, active, note,
                    created_by, created_at, updated_at
             FROM pricing_analytics_rules
             WHERE business_id = ? AND branch_id IN ('*', ?)
             ORDER BY effective_from DESC, rule_key ASC
             LIMIT 100`
          ).bind(businessId, branchId).all<PricingAnalyticsRuleRecord>();
      const rules = branchId === '*'
        ? (rulesRes.results || []).length > 0
          ? rulesRes.results || []
          : await ensureDefaultPricingAnalyticsRulesSeeded(env.DB, businessId, actorUid)
        : rulesRes.results || [];
      const policy = resolvePricingAnalyticsPolicyBundle(rules, { branchId, asOfDate });
      const windowStart = sanitizeIsoDate(
        url.searchParams.get('from_date'),
        daysAgoIso(Math.max(7, policy.analysis_lookback_days - 1))
      );

      const branchClause = branchId !== '*' ? ' AND branch_id = ?' : '';
      const dateParams = branchId !== '*' ? [businessId, windowStart, asOfDate, branchId] : [businessId, windowStart, asOfDate];
      const simpleParams = branchId !== '*' ? [businessId, branchId] : [businessId];

      const [
        skusRes,
        skuSummaryRes,
        pricePointsRes,
        pairsRes,
        skuCountsRes,
        totalsRes,
        promosRes,
        custRes,
        contractsRes,
        overdueRes,
        bundlesRes,
        decisionsRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT id AS sku_id, name AS sku_name, category, branch_id,
                  cost_price_minor, sell_price_minor, promo_price_minor, promo_label
           FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL${branchClause}
           ORDER BY updated_at DESC
           LIMIT 250`
        )
          .bind(...simpleParams)
          .all<PricingSkuCatalogInput>()
          .catch(() => ({ results: [] as PricingSkuCatalogInput[] })),

        env.DB.prepare(
          `SELECT business_id, branch_id, business_date, sku_id, sku_name, category,
                  qty_sold, qty_returned, qty_restocked, qty_adjusted,
                  revenue_minor, cogs_minor, discount_minor, tax_minor, gross_profit_minor,
                  tx_count, updated_at
           FROM daily_sku_branch_summary
           WHERE business_id = ? AND business_date >= ? AND business_date <= ?${branchClause}
           ORDER BY business_date DESC
           LIMIT 600`
        )
          .bind(...dateParams)
          .all<DailySkuBranchSummaryRow>()
          .catch(() => ({ results: [] as DailySkuBranchSummaryRow[] })),

        env.DB.prepare(
          `SELECT business_id, branch_id, business_date, sku_id, sku_name, category,
                  unit_price_minor, qty_sold, revenue_minor, cogs_minor, discount_minor,
                  promo_qty, regular_qty, tx_count, updated_at
           FROM daily_sku_price_points
           WHERE business_id = ? AND business_date >= ? AND business_date <= ?${branchClause}
           ORDER BY business_date DESC
           LIMIT 600`
        )
          .bind(...dateParams)
          .all<DailySkuPricePointRow>()
          .catch(() => ({ results: [] as DailySkuPricePointRow[] })),

        env.DB.prepare(
          `SELECT business_id, branch_id, sku_a_id, sku_a_name, sku_b_id, sku_b_name,
                  co_tx_count, combined_revenue_minor, combined_cogs_minor,
                  combined_margin_minor, last_seen_date
           FROM sku_basket_pairs
           WHERE business_id = ?${branchClause}
           ORDER BY co_tx_count DESC, updated_at DESC
           LIMIT 200`
        )
          .bind(...simpleParams)
          .all<SkuBasketPairRow>()
          .catch(() => ({ results: [] as SkuBasketPairRow[] })),

        env.DB.prepare(
          `SELECT business_id, branch_id, sku_id, sku_name, basket_tx_count
           FROM sku_basket_sku_counts
           WHERE business_id = ?${branchClause}
           ORDER BY basket_tx_count DESC
           LIMIT 250`
        )
          .bind(...simpleParams)
          .all<SkuBasketCountRow>()
          .catch(() => ({ results: [] as SkuBasketCountRow[] })),

        env.DB.prepare(
          `SELECT business_id, branch_id, total_baskets, multi_item_baskets
           FROM pricing_basket_totals
           WHERE business_id = ?${branchClause}
           LIMIT 50`
        )
          .bind(...simpleParams)
          .all<BasketTotalsRow>()
          .catch(() => ({ results: [] as BasketTotalsRow[] })),

        env.DB.prepare(
          `SELECT id, promo_code, name, promo_type, scope_type, scope_ref,
                  discount_bps, discount_minor, start_date, end_date, active
           FROM commerce_promotions
           WHERE business_id = ?${branchClause}
            ORDER BY active DESC, end_date DESC
           LIMIT 100`
        )
          .bind(...simpleParams)
          .all<PromotionInputRow>()
          .catch(() => ({ results: [] as PromotionInputRow[] })),

        env.DB.prepare(
          `SELECT business_id, customer_key, customer_id, customer_name, customer_phone,
                  branch_id, order_count, rebook_count, lifetime_revenue_minor,
                  lifetime_cogs_minor, lifetime_margin_minor, discount_received_minor,
                  first_purchase_date, last_purchase_date, avg_days_between_orders,
                  active_contract_mrr_minor, loyalty_points
           FROM customer_analytics_snapshots
           WHERE business_id = ?${branchClause}
           ORDER BY lifetime_revenue_minor DESC, last_purchase_date DESC
           LIMIT 200`
        )
          .bind(...simpleParams)
          .all<CustomerSnapshotInputRow>()
          .catch(() => ({ results: [] as CustomerSnapshotInputRow[] })),

        env.DB.prepare(
          `SELECT customer_id, renewal_date, recurring_amount_minor, status
           FROM customer_contracts
           WHERE business_id = ? AND status IN ('ACTIVE', 'RENEWAL_DUE')${branchClause}
            LIMIT 200`
        )
          .bind(...simpleParams)
          .all<{
            customer_id: string;
            renewal_date: string;
            recurring_amount_minor: number;
            status: string;
          }>()
          .catch(() => ({ results: [] })),

        env.DB.prepare(
          `SELECT customer_id, SUM(balance_minor) AS overdue_minor
           FROM ar_invoices
           WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL') AND due_date < ?${branchClause}
            GROUP BY customer_id
           LIMIT 200`
        )
          .bind(...(branchId !== '*' ? [businessId, asOfDate, branchId] : [businessId, asOfDate]))
          .all<{ customer_id: string; overdue_minor: number }>()
          .catch(() => ({ results: [] })),

        env.DB.prepare(
          `SELECT id, business_id, branch_id, bundle_code, bundle_name, sku_ids_json,
                  sku_names_json, regular_total_minor, bundle_price_minor, discount_bps,
                  estimated_margin_minor, source_decision_id, active, created_by,
                  created_at, updated_at
           FROM sku_bundles
           WHERE business_id = ?${branchClause}
            ORDER BY created_at DESC
            LIMIT 60`
        )
          .bind(...simpleParams)
          .all<SkuBundleRecord>()
          .catch(() => ({ results: [] as SkuBundleRecord[] })),

        env.DB.prepare(
          `SELECT id, business_id, branch_id, suggestion_type, target_id, target_label,
                  action_taken, previous_value_json, applied_value_json, data_used_json,
                  confidence_level, note, applied_by_uid, applied_by_name, created_at
           FROM pricing_suggestion_decisions
           WHERE business_id = ?${branchClause}
            ORDER BY created_at DESC
            LIMIT 60`
        )
          .bind(...simpleParams)
          .all<PricingDecisionRecord>()
          .catch(() => ({ results: [] as PricingDecisionRecord[] })),
      ]);

      const contractByCustomer = new Map<
        string,
        { mrrMinor: number; renewalDate: string | null }
      >();
      for (const c of contractsRes.results || []) {
        const prev = contractByCustomer.get(c.customer_id);
        const mrr = (prev?.mrrMinor || 0) + Math.max(0, Number(c.recurring_amount_minor) || 0);
        contractByCustomer.set(c.customer_id, {
          mrrMinor: mrr,
          renewalDate: prev?.renewalDate || c.renewal_date || null,
        });
      }

      const overdueByCustomer = new Map<string, number>();
      for (const o of overdueRes.results || []) {
        overdueByCustomer.set(o.customer_id, Math.max(0, Number(o.overdue_minor) || 0));
      }

      const enrichedCustomers = (custRes.results || []).map((c) => {
        const ctr = c.customer_id ? contractByCustomer.get(c.customer_id) : undefined;
        const overdue = c.customer_id ? overdueByCustomer.get(c.customer_id) || 0 : 0;
        return {
          ...c,
          active_contract_mrr_minor: Math.max(
            c.active_contract_mrr_minor || 0,
            ctr?.mrrMinor || 0
          ),
          has_active_contract: Boolean(ctr),
          contract_renewal_date: ctr?.renewalDate || null,
          overdue_balance_minor: overdue,
        };
      });

      const dataset: PricingCustomerDatasetInput = {
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        window_start: windowStart,
        window_end: asOfDate,
        policy,
        skus: skusRes.results || [],
        daily_sku_summary: skuSummaryRes.results || [],
        daily_price_points: pricePointsRes.results || [],
        basket_pairs: pairsRes.results || [],
        basket_sku_counts: skuCountsRes.results || [],
        basket_totals: totalsRes.results || [],
        promotions: promosRes.results || [],
        customer_snapshots: enrichedCustomers,
      };

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        rules,
        dataset,
        bundles: bundlesRes.results || [],
        recent_decisions: decisionsRes.results || [],
      });
    });

    // -------------------------------------------------------------------------
    // POST /api/v2/pricing-analytics/decisions
    // Strict human-in-the-loop gate: suggestions are NEVER auto-applied.
    // Every application or dismissal requires an explicit human action, data_used,
    // confidence_level, idempotency key, and audit trail.
    // -------------------------------------------------------------------------
    router.post('/api/v2/pricing-analytics/decisions', async ({ request, env }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);

      if (!['admin', 'owner', 'manager', 'accountant'].includes(ctx.role)) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Role '${ctx.role}' cannot approve or apply pricing or customer analytics suggestions.`
        );
      }

      const body = await readJsonBody(request);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const suggestionType = String(body.suggestion_type || '')
        .trim()
        .toUpperCase() as PricingSuggestionType;
      if (!VALID_SUGGESTION_TYPES.has(suggestionType)) {
        throw new GuardError(400, 'INVALID_SUGGESTION_TYPE', 'Invalid suggestion_type.');
      }

      const actionTaken = String(body.action_taken || '').trim().toUpperCase();
      if (actionTaken !== 'APPLIED' && actionTaken !== 'DISMISSED') {
        throw new GuardError(400, 'INVALID_ACTION', "action_taken must be 'APPLIED' or 'DISMISSED'.");
      }

      const branchId = resolveBranchId(ctx, body.branch_id);
      if (suggestionType === 'PRICE_CHANGE') {
        requirePermission(ctx, 'inventory.adjust', branchId);
      } else {
        requirePermission(ctx, 'sales.create', branchId);
      }

      const targetId = cleanText(body.target_id, 120);
      const targetLabel = cleanText(body.target_label, 180);
      if (!targetId || !targetLabel) {
        throw new GuardError(400, 'INVALID_TARGET', 'target_id and target_label are required.');
      }
      const prevObj =
        body.previous_value && typeof body.previous_value === 'object' && !Array.isArray(body.previous_value)
          ? (body.previous_value as Record<string, unknown>)
          : {};
      const appliedObj =
        body.applied_value && typeof body.applied_value === 'object' && !Array.isArray(body.applied_value)
          ? (body.applied_value as Record<string, unknown>)
          : {};

      let authorizedSkuRow: {
        id: string;
        sell_price_minor: number;
        cost_price_minor: number;
        branch_id: string;
      } | null = null;
      let bundleSkuIds: string[] = [];
      let bundleSkuNames: string[] = [];
      if (actionTaken === 'APPLIED' && suggestionType === 'PRICE_CHANGE') {
        authorizedSkuRow = await env.DB.prepare(
          `SELECT id, sell_price_minor, cost_price_minor, branch_id
           FROM vendor_skus
           WHERE business_id = ? AND id = ? AND branch_id = ? AND deleted_at IS NULL
           LIMIT 1`
        )
          .bind(businessId, targetId, branchId)
          .first<{
            id: string;
            sell_price_minor: number;
            cost_price_minor: number;
            branch_id: string;
          }>();
        if (!authorizedSkuRow) {
          throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${targetId}' not found in the selected branch.`);
        }
      }
      if (actionTaken === 'APPLIED' && suggestionType === 'BUNDLE_CREATE') {
        bundleSkuIds = Array.isArray(appliedObj.sku_ids)
          ? appliedObj.sku_ids.map((value) => String(value || '').trim()).filter(Boolean)
          : [];
        if (bundleSkuIds.length < 2 || new Set(bundleSkuIds).size !== bundleSkuIds.length) {
          throw new GuardError(400, 'INVALID_BUNDLE', 'Bundle requires at least 2 distinct SKUs.');
        }
        const skuPlaceholders = bundleSkuIds.map(() => '?').join(', ');
        const linkedSkus = await env.DB.prepare(
          `SELECT id, name FROM vendor_skus
           WHERE business_id = ? AND branch_id = ? AND deleted_at IS NULL
             AND id IN (${skuPlaceholders})`
        )
          .bind(businessId, branchId, ...bundleSkuIds)
          .all<{ id: string; name: string }>();
        if ((linkedSkus.results || []).length !== bundleSkuIds.length) {
          throw new GuardError(
            404,
            'BUNDLE_SKU_NOT_FOUND',
            'Every bundle SKU must belong to the selected business and branch.'
          );
        }
        const nameById = new Map((linkedSkus.results || []).map((sku) => [sku.id, sku.name]));
        bundleSkuNames = bundleSkuIds.map((skuId) => nameById.get(skuId) || skuId);
      }

      const idemKey = await scopePricingIdempotencyKey(
        rawIdemKey,
        businessId,
        branchId,
        `decision:${suggestionType}:${actionTaken}`,
        targetId
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, replayed: true });

      const confidenceLevel = String(body.confidence_level || '')
        .trim()
        .toUpperCase() as ConfidenceLevel;
      if (!VALID_CONFIDENCE.has(confidenceLevel)) {
        throw new GuardError(
          400,
          'INVALID_CONFIDENCE',
          'confidence_level (LOW, MEDIUM, or HIGH) is required.'
        );
      }

      const dataUsed = body.data_used;
      if (
        !dataUsed ||
        typeof dataUsed !== 'object' ||
        Array.isArray(dataUsed) ||
        typeof (dataUsed as Record<string, unknown>).metrics_summary !== 'string'
      ) {
        throw new GuardError(
          400,
          'MISSING_EVIDENCE',
          'data_used evidence with metrics_summary must accompany every human decision.'
        );
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const decisionId = nextId('pdec');
      const note = cleanText(body.note, 280);

      let updatedSku: { sku_id: string; sell_price_minor: number } | null = null;
      let createdBundle: SkuBundleRecord | null = null;

      if (actionTaken === 'APPLIED' && suggestionType === 'PRICE_CHANGE') {
        const skuRow = authorizedSkuRow;
        if (!skuRow) {
          throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${targetId}' not found in the selected branch.`);
        }

        const newPriceMinor = Math.round(Number(appliedObj.sell_price_minor));
        if (!Number.isFinite(newPriceMinor) || newPriceMinor <= 0) {
          throw new GuardError(
            400,
            'INVALID_PRICE',
            'applied_value.sell_price_minor must be a positive integer.'
          );
        }

        await env.DB.prepare(
          `UPDATE vendor_skus
           SET sell_price_minor = ?, rev = rev + 1, updated_at = ?
           WHERE business_id = ? AND id = ? AND branch_id = ?`
        )
          .bind(newPriceMinor, nowIso, businessId, targetId, branchId)
          .run();

        // Keep consumer listing price synchronized when published (ignore if table absent in unit DB)
        await env.DB.prepare(
          `UPDATE vendor_listings SET price = ?, updated_at = ? WHERE vendor_uid = ? AND id = ?`
        )
          .bind(newPriceMinor / 100, nowIso, businessId, `${businessId}:${targetId}`)
          .run()
          .catch(() => undefined);

        prevObj.sell_price_minor = skuRow.sell_price_minor;
        updatedSku = { sku_id: targetId, sell_price_minor: newPriceMinor };
      }

      if (actionTaken === 'APPLIED' && suggestionType === 'BUNDLE_CREATE') {
        const rawSkuIds = bundleSkuIds;
        const rawSkuNames = bundleSkuNames;

        const bundlePriceMinor = Math.round(Number(appliedObj.bundle_price_minor));
        const regularTotalMinor = Math.round(Number(appliedObj.regular_total_minor || bundlePriceMinor));
        const discountBps = Math.max(0, Math.min(9000, Math.round(Number(appliedObj.discount_bps || 0))));
        const estimatedMarginMinor = Math.round(Number(appliedObj.estimated_margin_minor || 0));
        if (!Number.isFinite(bundlePriceMinor) || bundlePriceMinor <= 0) {
          throw new GuardError(400, 'INVALID_BUNDLE_PRICE', 'bundle_price_minor must be positive.');
        }

        const bundleName =
          cleanText(appliedObj.bundle_name, 140) || cleanText(targetLabel, 140) || 'Custom Bundle';
        const bundleCode =
          cleanText(appliedObj.bundle_code, 48)?.toUpperCase() ||
          `BND-${Date.now().toString(36).toUpperCase().slice(-6)}`;
        const bundleId = nextId('bnd');

        await env.DB.prepare(
          `INSERT INTO sku_bundles (
            id, business_id, branch_id, bundle_code, bundle_name,
            sku_ids_json, sku_names_json, regular_total_minor, bundle_price_minor,
            discount_bps, estimated_margin_minor, source_decision_id, active,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
          .bind(
            bundleId,
            businessId,
            branchId,
            bundleCode,
            bundleName,
            JSON.stringify(rawSkuIds),
            JSON.stringify(rawSkuNames),
            Math.max(bundlePriceMinor, regularTotalMinor),
            bundlePriceMinor,
            discountBps,
            estimatedMarginMinor,
            decisionId,
            actorUid,
            nowIso,
            nowIso
          )
          .run();

        createdBundle = {
          id: bundleId,
          business_id: businessId,
          branch_id: branchId,
          bundle_code: bundleCode,
          bundle_name: bundleName,
          sku_ids_json: JSON.stringify(rawSkuIds),
          sku_names_json: JSON.stringify(rawSkuNames),
          regular_total_minor: Math.max(bundlePriceMinor, regularTotalMinor),
          bundle_price_minor: bundlePriceMinor,
          discount_bps: discountBps,
          estimated_margin_minor: estimatedMarginMinor,
          source_decision_id: decisionId,
          active: 1,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };
      }

      const decision: PricingDecisionRecord = {
        id: decisionId,
        business_id: businessId,
        branch_id: branchId,
        suggestion_type: suggestionType,
        target_id: targetId,
        target_label: targetLabel,
        action_taken: actionTaken as 'APPLIED' | 'DISMISSED',
        previous_value_json: JSON.stringify(prevObj),
        applied_value_json: JSON.stringify(appliedObj),
        data_used_json: JSON.stringify(dataUsed),
        confidence_level: confidenceLevel,
        note,
        applied_by_uid: actorUid,
        applied_by_name: ctx.username || null,
        created_at: nowIso,
      };

      await env.DB.prepare(
        `INSERT INTO pricing_suggestion_decisions (
          id, business_id, branch_id, suggestion_type, target_id, target_label,
          action_taken, previous_value_json, applied_value_json, data_used_json,
          confidence_level, note, applied_by_uid, applied_by_name, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          decision.id,
          decision.business_id,
          decision.branch_id,
          decision.suggestion_type,
          decision.target_id,
          decision.target_label,
          decision.action_taken,
          decision.previous_value_json,
          decision.applied_value_json,
          decision.data_used_json,
          decision.confidence_level,
          decision.note,
          decision.applied_by_uid,
          decision.applied_by_name,
          idemKey,
          decision.created_at
        )
        .run();

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: `PRICING_SUGGESTION_${actionTaken}`,
        entityType: suggestionType.toLowerCase(),
        entityId: targetId,
        actorUid,
        actorRole: ctx.role,
        payload: {
          decision_id: decision.id,
          suggestion_type: suggestionType,
          target_label: targetLabel,
          confidence_level: confidenceLevel,
          previous_value: prevObj,
          applied_value: appliedObj,
        },
        createdAt: nowIso,
      });

      const response = {
        ok: true as const,
        decision,
        bundle: createdBundle,
        updated_sku: updatedSku,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'pricing_suggestion_decisions',
          decision.id,
          response,
          nowIso
        ),
      ]);
      return jsonResponse(response);
    });

    // -------------------------------------------------------------------------
    // GET /api/v2/pricing-analytics/decisions & /bundles
    // -------------------------------------------------------------------------
    router.get('/api/v2/pricing-analytics/decisions', async ({ request, env, url }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolvePricingBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const branchClause = branchId === '*' ? '' : ' AND branch_id = ?';
      const res = await env.DB.prepare(
        `SELECT id, business_id, branch_id, suggestion_type, target_id, target_label,
                action_taken, previous_value_json, applied_value_json, data_used_json,
                confidence_level, note, applied_by_uid, applied_by_name, created_at
         FROM pricing_suggestion_decisions
         WHERE business_id = ?${branchClause}
         ORDER BY created_at DESC
         LIMIT 100`
      )
        .bind(...(branchId === '*' ? [businessId] : [businessId, branchId]))
        .all<PricingDecisionRecord>()
        .catch(() => ({ results: [] as PricingDecisionRecord[] }));

      return jsonResponse({ ok: true, business_id: businessId, decisions: res.results || [] });
    });

    router.get('/api/v2/pricing-analytics/bundles', async ({ request, env, url }) => {
      await ensurePricingAnalyticsSchema(env.DB, env);
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolvePricingBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const branchClause = branchId === '*' ? '' : ' AND branch_id = ?';
      const res = await env.DB.prepare(
        `SELECT id, business_id, branch_id, bundle_code, bundle_name, sku_ids_json,
                sku_names_json, regular_total_minor, bundle_price_minor, discount_bps,
                estimated_margin_minor, source_decision_id, active, created_by,
                created_at, updated_at
         FROM sku_bundles
         WHERE business_id = ?${branchClause}
         ORDER BY created_at DESC
         LIMIT 100`
      )
        .bind(...(branchId === '*' ? [businessId] : [businessId, branchId]))
        .all<SkuBundleRecord>()
        .catch(() => ({ results: [] as SkuBundleRecord[] }));

      return jsonResponse({ ok: true, business_id: businessId, bundles: res.results || [] });
    });
  },
};
