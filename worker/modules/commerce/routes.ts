import {
  addIsoDays,
  buildLoyaltyAccrualJournalInput,
  computeLoyaltyEarnPoints,
  resolveEffectiveLoyaltyRule,
  validateLoyaltyRedemption,
} from '../../../src/shared/crmSales/engine.ts';
import type { GiftCardRecord, LayawayPlanRecord } from '../../../src/shared/crmSales/types.ts';
import { computeLineTaxMinor } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { ArCustomerRecord } from '../../../src/shared/customerLedger/types.ts';
import {
  buildCommerceReturnExchangeJournalInput,
  buildCommerceSaleJournalInput,
} from '../../../src/shared/commerce/accountingEngine.ts';
import {
  asIntMinor,
  evaluateCouponEligibility,
  priceCommerceOrderLines,
  resolveConsumerPublishedSkuPrice,
  resolveEffectivePriceLevel,
  resolveEffectivePublishSettings,
  resolveEffectiveReturnReason,
} from '../../../src/shared/commerce/pricingEngine.ts';
import {
  computeBasketAnalysisReport,
  computeCategoryProfitabilityReport,
  computeGrossMarginReport,
  type BasketOrderLineInput,
  type SkuSalesAggInput,
} from '../../../src/shared/commerce/reportsEngine.ts';
import type {
  CommerceOrderChannel,
  CommerceOrderLineInput,
  CommerceOrderRecord,
  CommercePolicyRuleKey,
  CommercePolicyRuleRow,
  CommerceReturnExchangeRecord,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  PriceLevelChannel,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PromotionRecord,
  PromotionScopeType,
  PromotionType,
  ReturnReasonCodeRecord,
  SkuPriceTierRecord,
} from '../../../src/shared/commerce/types.ts';
import type { KraTaxTypeCode } from '../../../src/shared/types.ts';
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
  issueSkuStockForOperation,
  issueSkuStockForOperations,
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
import { assertPosCreditLimitAllowed } from '../customerLedger/routes.ts';
import type { Env } from '../../index.ts';
import type { WorkerModule } from '../registry.ts';
import type { AnalyticsEventLineItem } from '../../../src/shared/analytics/types.ts';
import { enqueueAnalyticsAggregateJob } from '../analytics/aggregateJob.ts';
import {
  ensureCommerceCoaAccounts,
  resolveBestActiveCommercePromoForListing,
  syncVendorListingsForPublishSwitch,
} from './consumerPublish.ts';
import {
  buildArInvoiceInsertStatement,
  cleanInt,
  cleanIsoDate,
  cleanNum,
  loadActiveSkusMap,
  loadCrmLoyaltyContext,
  loadPricingContext,
  makeDocNo,
  prepareRepCommissionAccrual,
} from './helpers.ts';
import { registerCommerceVanAndRepRoutes } from './vanRoutes.ts';

const VALID_CHANNELS = new Set<CommerceOrderChannel>(['RETAIL', 'WHOLESALE', 'CONSUMER', 'VAN']);
const VALID_LEVEL_CHANNELS = new Set<PriceLevelChannel>([
  'RETAIL',
  'WHOLESALE',
  'VIP',
  'DISTRIBUTOR',
  'CONSUMER',
]);
const VALID_PROMO_TYPES = new Set<PromotionType>([
  'PCT_BPS',
  'FIXED_MINOR',
  'VOLUME_TIER',
  'BUY_X_GET_Y',
]);
const VALID_PROMO_SCOPES = new Set<PromotionScopeType>([
  'ALL',
  'CATEGORY',
  'SKU',
  'PRICE_LEVEL',
]);

export const commerceModule: WorkerModule = {
  name: 'commerce',
  register(router) {
    // 1. Commerce Policies (effective-dated, NEEDS_VERIFICATION defaults)
    router.get('/api/v2/commerce/policies', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const res =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT * FROM commerce_policy_rules
               WHERE business_id = ?
               ORDER BY rule_key ASC, effective_from DESC
               LIMIT 60`
            )
              .bind(businessId)
              .all<CommercePolicyRuleRow>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_policy_rules
               WHERE business_id = ? AND branch_id IN (?, '*')
               ORDER BY rule_key ASC, effective_from DESC
               LIMIT 60`
            )
              .bind(businessId, branchScope)
              .all<CommercePolicyRuleRow>();
      return jsonResponse({ ok: true, business_id: businessId, policies: res.results || [] });
    });

    router.post('/api/v2/commerce/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      requirePermission(ctx, 'branches.manage', branchScope === '__consolidated__' ? undefined : branchScope);
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as CommercePolicyRuleKey;
      const unit = String(body.unit || 'bps').trim() as CommercePolicyRuleRow['unit'];
      const valueInt = cleanInt(body.value_int, 0);
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('cpol');
      const result = { ok: true, id, rule_key: ruleKey, value_int: valueInt, verification_status: verStatus };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_policy_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          unit,
          effectiveFrom,
          effectiveTo,
          verStatus,
          cleanText(body.note, 200),
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_policy_rules', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 2. Consumer Price-Publishing Switch
    router.get('/api/v2/commerce/publish-switch', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchId);
      const asOf = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());

      const [settingsRes, levelsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM commerce_price_publish_settings
           WHERE business_id = ? AND branch_id IN (?, 'main', '*')
           ORDER BY effective_from DESC, updated_at DESC
           LIMIT 30`
        )
          .bind(businessId, branchId)
          .all<PricePublishSettingsRecord>(),
        env.DB.prepare(
          `SELECT * FROM commerce_price_levels
           WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND active = 1
           ORDER BY is_default DESC, level_code ASC
           LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<PriceLevelRecord>(),
      ]);

      const effective = resolveEffectivePublishSettings(settingsRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOf,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        effective,
        history: settingsRes.results || [],
        price_levels: levelsRes.results || [],
      });
    });

    router.post('/api/v2/commerce/publish-switch', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const publishConsumerPrices =
        body.publish_consumer_prices === false || body.publish_consumer_prices === 0 ? 0 : 1;
      const publishedPriceLevelId = cleanText(body.published_price_level_id, 64);
      const publishPromoPrices =
        body.publish_promo_prices === false || body.publish_promo_prices === 0 ? 0 : 1;
      const publishWholesaleTiers =
        body.publish_wholesale_tiers === true || body.publish_wholesale_tiers === 1 ? 1 : 0;
      const hideOutOfStock =
        body.hide_out_of_stock === true || body.hide_out_of_stock === 1 ? 1 : 0;
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const requestedId = cleanText(body.id, 64);
      const id = requestedId || nextId('pubsw');
      const nowIso = new Date().toISOString();

      if (publishedPriceLevelId) {
        const lvl = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, publishedPriceLevelId)
          .first<{ id: string; branch_id: string }>();
        if (!lvl) {
          throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Published price level not found.');
        }
        if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
        }
      }

      if (requestedId) {
        const existingSetting = await env.DB.prepare(
          'SELECT branch_id FROM commerce_price_publish_settings WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, requestedId)
          .first<{ branch_id: string }>();
        if (existingSetting && existingSetting.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Publish setting belongs to another branch.');
        }
      }

      const setting: PricePublishSettingsRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        publish_consumer_prices: publishConsumerPrices,
        published_price_level_id: publishedPriceLevelId,
        publish_promo_prices: publishPromoPrices,
        publish_wholesale_tiers: publishWholesaleTiers,
        hide_out_of_stock: hideOutOfStock,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verStatus,
        notes: cleanText(body.notes, 200),
        updated_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_price_publish_settings (
            id, business_id, branch_id, publish_consumer_prices, published_price_level_id,
            publish_promo_prices, publish_wholesale_tiers, hide_out_of_stock,
            effective_from, effective_to, verification_status, notes, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            publish_consumer_prices = excluded.publish_consumer_prices,
            published_price_level_id = excluded.published_price_level_id,
            publish_promo_prices = excluded.publish_promo_prices,
            publish_wholesale_tiers = excluded.publish_wholesale_tiers,
            hide_out_of_stock = excluded.hide_out_of_stock,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at
          WHERE commerce_price_publish_settings.branch_id = excluded.branch_id`
        ).bind(
          setting.id,
          businessId,
          branchId,
          setting.publish_consumer_prices,
          setting.published_price_level_id,
          setting.publish_promo_prices,
          setting.publish_wholesale_tiers,
          setting.hide_out_of_stock,
          setting.effective_from,
          setting.effective_to,
          setting.verification_status,
          setting.notes,
          setting.updated_by,
          nowIso,
          nowIso
        ),
      ]);

      const syncSummary = await syncVendorListingsForPublishSwitch(env.DB, businessId, branchId);
      const result = { ok: true, setting, sync_summary: syncSummary };
      await runBatches(env.DB, [
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_price_publish_settings', setting.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    router.get('/api/v2/commerce/consumer-prices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchId);
      const asOf = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());

      const [settingsRes, levelsRes, tiersRes, promosRes, skusRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM commerce_price_publish_settings
           WHERE business_id = ? AND branch_id IN (?, 'main', '*')
           ORDER BY effective_from DESC, updated_at DESC LIMIT 20`
        )
          .bind(businessId, branchId)
          .all<PricePublishSettingsRecord>(),
        env.DB.prepare(
          `SELECT * FROM commerce_price_levels
           WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND active = 1 LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<PriceLevelRecord>(),
        env.DB.prepare(
          `SELECT * FROM commerce_sku_prices
           WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND active = 1 ORDER BY tier_min_qty ASC LIMIT 500`
        )
          .bind(businessId, branchId)
          .all<SkuPriceTierRecord>(),
        env.DB.prepare(
          `SELECT * FROM commerce_promotions
           WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND active = 1 AND start_date <= ? AND end_date >= ? ORDER BY priority ASC LIMIT 100`
        )
          .bind(businessId, branchId, asOf, asOf)
          .all<PromotionRecord>()
          .catch(() => ({ results: [] as PromotionRecord[] })),
        env.DB.prepare(
          `SELECT s.id, s.sku_code, s.name, s.category, s.sell_price_minor, s.promo_price_minor,
                  COALESCE(l.qty, 0) AS qty
           FROM vendor_skus s
           LEFT JOIN vendor_stock_levels l
             ON l.business_id = s.business_id AND l.sku_id = s.id AND l.branch_id = ? AND l.deleted_at IS NULL
           WHERE s.business_id = ? AND s.deleted_at IS NULL
           ORDER BY s.name ASC
           LIMIT 200`
        )
          .bind(branchId, businessId)
          .all<{
            id: string;
            sku_code: string;
            name: string;
            category: string;
            sell_price_minor: number;
            promo_price_minor: number | null;
            qty: number;
          }>(),
      ]);

      const activeSwitch = resolveEffectivePublishSettings(settingsRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOf,
      });
      const publishedLevel = resolveEffectivePriceLevel(levelsRes.results || [], {
        business_id: businessId,
        price_level_id: activeSwitch?.published_price_level_id || null,
        as_of_date: asOf,
      });
      const tiersBySku = new Map<string, SkuPriceTierRecord[]>();
      for (const t of tiersRes.results || []) {
        const arr = tiersBySku.get(t.sku_id) || [];
        arr.push(t);
        tiersBySku.set(t.sku_id, arr);
      }
      const activePromos = promosRes.results || [];
      const showPromo = activeSwitch ? Number(activeSwitch.publish_promo_prices ?? 1) === 1 : true;

      const items = (skusRes.results || []).map((sku) => {
        const resolved = resolveConsumerPublishedSkuPrice({
          business_id: businessId,
          base_sell_price_minor: Number(sku.sell_price_minor || 0),
          promo_price_minor: sku.promo_price_minor,
          units_remaining: Number(sku.qty || 0),
          publish_settings: activeSwitch,
          published_level: publishedLevel,
          sku_tiers: tiersBySku.get(sku.id) || [],
          as_of_date: asOf,
        });
        const commercePromo = showPromo
          ? resolveBestActiveCommercePromoForListing({
              regularPriceMinor: resolved.regular_price_minor,
              skuId: sku.id,
              skuCode: sku.sku_code,
              category: sku.category,
              publishedLevel,
              promotions: activePromos,
              asOfDate: asOf,
            })
          : { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };
        let finalPromoMinor = showPromo ? resolved.promo_price_minor : null;
        if (
          commercePromo.promoPriceMinor !== null &&
          (finalPromoMinor === null || commercePromo.promoPriceMinor < finalPromoMinor)
        ) {
          finalPromoMinor = commercePromo.promoPriceMinor;
        }
        return {
          sku_id: sku.id,
          sku_code: sku.sku_code,
          name: sku.name,
          category: sku.category,
          base_sell_price_minor: sku.sell_price_minor,
          units_remaining: sku.qty,
          ...resolved,
          promo_price_minor: finalPromoMinor,
          published_price_minor: finalPromoMinor && finalPromoMinor < resolved.regular_price_minor ? finalPromoMinor : resolved.published_price_minor,
        };
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        publish_settings: activeSwitch,
        published_level: publishedLevel,
        items,
      });
    });

    // 3. Price Levels & Tiered SKU Prices
    router.get('/api/v2/commerce/price-levels', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const res =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT * FROM commerce_price_levels
               WHERE business_id = ?
               ORDER BY is_default DESC, level_code ASC
               LIMIT 50`
            )
              .bind(businessId)
              .all<PriceLevelRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_price_levels
               WHERE business_id = ? AND branch_id IN (?, 'main', '*')
               ORDER BY is_default DESC, level_code ASC
               LIMIT 50`
            )
              .bind(businessId, branchScope)
              .all<PriceLevelRecord>();
      return jsonResponse({ ok: true, business_id: businessId, price_levels: res.results || [] });
    });

    router.post('/api/v2/commerce/price-levels', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const levelCode = String(body.level_code || '').trim().toUpperCase().slice(0, 32);
      const name = cleanText(body.name, 100);
      const rawChannel = String(body.channel || 'RETAIL').trim().toUpperCase() as PriceLevelChannel;
      if (!levelCode || !name || !VALID_LEVEL_CHANNELS.has(rawChannel)) {
        throw new GuardError(400, 'INVALID_PRICE_LEVEL', 'level_code, name, and valid channel are required.');
      }

      const id = cleanText(body.id, 64) || nextId('plvl');
      const existingLevels = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (level_code = ? OR id = ?)'
      )
        .bind(businessId, levelCode, id)
        .all<{ id: string; branch_id: string }>();
      for (const ex of existingLevels.results || []) {
        if (ex.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
        }
      }

      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const nowIso = new Date().toISOString();

      const level: PriceLevelRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        level_code: levelCode,
        name,
        channel: rawChannel,
        adjustment_bps: cleanInt(body.adjustment_bps, 0),
        min_order_qty: Math.max(0, cleanNum(body.min_order_qty, 1)),
        publish_to_consumer: body.publish_to_consumer === true || body.publish_to_consumer === 1 ? 1 : 0,
        is_default: body.is_default === true || body.is_default === 1 ? 1 : 0,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 200),
      };

      const stmts: D1Statement[] = [];
      if (level.is_default === 1) {
        stmts.push(
          env.DB.prepare('UPDATE commerce_price_levels SET is_default = 0 WHERE business_id = ? AND branch_id = ?').bind(
            businessId,
            branchId
          )
        );
      }
      stmts.push(
        env.DB.prepare(
          `INSERT INTO commerce_price_levels (
            id, business_id, branch_id, level_code, name, channel, adjustment_bps,
            min_order_qty, publish_to_consumer, is_default, effective_from, effective_to,
            verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, level_code) DO UPDATE SET
            name = excluded.name,
            channel = excluded.channel,
            adjustment_bps = excluded.adjustment_bps,
            min_order_qty = excluded.min_order_qty,
            publish_to_consumer = excluded.publish_to_consumer,
            is_default = excluded.is_default,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          level.id,
          businessId,
          branchId,
          level.level_code,
          level.name,
          level.channel,
          level.adjustment_bps,
          level.min_order_qty,
          level.publish_to_consumer,
          level.is_default,
          level.effective_from,
          level.effective_to,
          level.verification_status,
          level.active,
          level.notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      const result = { ok: true, price_level: level };
      await runBatches(env.DB, [
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_price_levels', level.id, result, nowIso),
      ]);
      await syncVendorListingsForPublishSwitch(env.DB, businessId, branchId);
      return jsonResponse(result, 201);
    });

    router.get('/api/v2/commerce/sku-prices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const skuId = cleanText(url.searchParams.get('sku_id'), 64);
      const res =
        branchScope === '__consolidated__'
          ? skuId
            ? await env.DB.prepare(
                `SELECT * FROM commerce_sku_prices
                 WHERE business_id = ? AND sku_id = ?
                 ORDER BY price_level_id ASC, tier_min_qty ASC
                 LIMIT 100`
              )
                .bind(businessId, skuId)
                .all<SkuPriceTierRecord>()
            : await env.DB.prepare(
                `SELECT * FROM commerce_sku_prices
                 WHERE business_id = ?
                 ORDER BY sku_id ASC, tier_min_qty ASC
                 LIMIT 300`
              )
                .bind(businessId)
                .all<SkuPriceTierRecord>()
          : skuId
            ? await env.DB.prepare(
                `SELECT * FROM commerce_sku_prices
                 WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND sku_id = ?
                 ORDER BY price_level_id ASC, tier_min_qty ASC
                 LIMIT 100`
              )
                .bind(businessId, branchScope, skuId)
                .all<SkuPriceTierRecord>()
            : await env.DB.prepare(
                `SELECT * FROM commerce_sku_prices
                 WHERE business_id = ? AND branch_id IN (?, 'main', '*')
                 ORDER BY sku_id ASC, tier_min_qty ASC
                 LIMIT 300`
              )
                .bind(businessId, branchScope)
                .all<SkuPriceTierRecord>();
      return jsonResponse({ ok: true, business_id: businessId, sku_prices: res.results || [] });
    });

    router.post('/api/v2/commerce/sku-prices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.discount', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const priceLevelId = cleanText(body.price_level_id, 64);
      const skuId = cleanText(body.sku_id, 64);
      const unitPriceMinor = cleanInt(body.unit_price_minor, -1);
      if (!priceLevelId || !skuId || unitPriceMinor < 0) {
        throw new GuardError(400, 'INVALID_SKU_PRICE', 'price_level_id, sku_id, and unit_price_minor >= 0 are required.');
      }

      const [lvl, skuRow] = await Promise.all([
        env.DB.prepare('SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, priceLevelId)
          .first<{ id: string; branch_id: string }>(),
        env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
          .bind(businessId, skuId)
          .first<{ id: string }>(),
      ]);
      if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
      if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
        throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
      }
      if (!skuRow) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found.');

      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existingTier = await env.DB.prepare(
          'SELECT branch_id FROM commerce_sku_prices WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, requestedId)
          .first<{ branch_id: string }>();
        if (existingTier && existingTier.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'SKU price tier belongs to another branch.');
        }
      }

      const id = requestedId || nextId('skup');
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const nowIso = new Date().toISOString();
      const publishOverride =
        body.publish_override === null || body.publish_override === undefined
          ? null
          : body.publish_override === true || body.publish_override === 1
            ? 1
            : 0;

      const tier: SkuPriceTierRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        price_level_id: priceLevelId,
        sku_id: skuId,
        tier_min_qty: Math.max(1, cleanNum(body.tier_min_qty, 1)),
        unit_price_minor: unitPriceMinor,
        discount_bps: Math.max(0, Math.min(10000, cleanInt(body.discount_bps, 0))),
        publish_override: publishOverride,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        active: body.active === false || body.active === 0 ? 0 : 1,
      };
      const result = { ok: true, sku_price: tier };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_sku_prices (
            id, business_id, branch_id, price_level_id, sku_id, tier_min_qty,
            unit_price_minor, discount_bps, publish_override, effective_from, effective_to,
            active, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            tier_min_qty = excluded.tier_min_qty,
            unit_price_minor = excluded.unit_price_minor,
            discount_bps = excluded.discount_bps,
            publish_override = excluded.publish_override,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            active = excluded.active,
            updated_at = excluded.updated_at
          WHERE commerce_sku_prices.branch_id = excluded.branch_id`
        ).bind(
          tier.id,
          businessId,
          branchId,
          tier.price_level_id,
          tier.sku_id,
          tier.tier_min_qty,
          tier.unit_price_minor,
          tier.discount_bps,
          tier.publish_override,
          tier.effective_from,
          tier.effective_to,
          tier.active,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_sku_prices', tier.id, result, nowIso),
      ]);
      await syncVendorListingsForPublishSwitch(env.DB, businessId, branchId);
      return jsonResponse(result, 201);
    });

    // 4. Customer-Specific Prices & Commercial Credit Profiles
    router.get('/api/v2/commerce/customer-prices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);
      const res =
        branchScope === '__consolidated__'
          ? customerId
            ? await env.DB.prepare(
                `SELECT * FROM commerce_customer_prices
                 WHERE business_id = ? AND customer_id = ?
                 ORDER BY min_qty ASC
                 LIMIT 100`
              )
                .bind(businessId, customerId)
                .all<CustomerSpecificPriceRecord>()
            : await env.DB.prepare(
                `SELECT * FROM commerce_customer_prices
                 WHERE business_id = ?
                 ORDER BY customer_id ASC, min_qty ASC
                 LIMIT 250`
              )
                .bind(businessId)
                .all<CustomerSpecificPriceRecord>()
          : customerId
            ? await env.DB.prepare(
                `SELECT * FROM commerce_customer_prices
                 WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND customer_id = ?
                 ORDER BY min_qty ASC
                 LIMIT 100`
              )
                .bind(businessId, branchScope, customerId)
                .all<CustomerSpecificPriceRecord>()
            : await env.DB.prepare(
                `SELECT * FROM commerce_customer_prices
                 WHERE business_id = ? AND branch_id IN (?, 'main', '*')
                 ORDER BY customer_id ASC, min_qty ASC
                 LIMIT 250`
              )
                .bind(businessId, branchScope)
                .all<CustomerSpecificPriceRecord>();
      return jsonResponse({ ok: true, business_id: businessId, customer_prices: res.results || [] });
    });

    router.post('/api/v2/commerce/customer-prices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.discount', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) {
        throw new GuardError(400, 'INVALID_CUSTOMER_PRICE', 'customer_id is required.');
      }
      const skuIdInput = cleanText(body.sku_id, 64);

      const [custRow, skuRow] = await Promise.all([
        env.DB.prepare('SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId)
          .first<{ id: string }>(),
        skuIdInput
          ? env.DB.prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1')
              .bind(businessId, skuIdInput)
              .first<{ id: string }>()
          : Promise.resolve({ id: '__none__' }),
      ]);
      if (!custRow) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
      if (skuIdInput && !skuRow) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found.');

      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existingPrice = await env.DB.prepare(
          'SELECT branch_id FROM commerce_customer_prices WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, requestedId)
          .first<{ branch_id: string }>();
        if (existingPrice && existingPrice.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Customer price belongs to another branch.');
        }
      }

      const id = requestedId || nextId('cprice');
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const nowIso = new Date().toISOString();

      const rec: CustomerSpecificPriceRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        customer_id: customerId,
        sku_id: skuIdInput,
        category: cleanText(body.category, 64),
        min_qty: Math.max(1, cleanNum(body.min_qty, 1)),
        unit_price_minor:
          body.unit_price_minor !== null && body.unit_price_minor !== undefined
            ? Math.max(0, cleanInt(body.unit_price_minor, 0))
            : null,
        discount_bps: Math.max(0, Math.min(10000, cleanInt(body.discount_bps, 0))),
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 200),
      };
      const result = { ok: true, customer_price: rec };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_customer_prices (
            id, business_id, branch_id, customer_id, sku_id, category, min_qty,
            unit_price_minor, discount_bps, effective_from, effective_to, active,
            notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            sku_id = excluded.sku_id,
            category = excluded.category,
            min_qty = excluded.min_qty,
            unit_price_minor = excluded.unit_price_minor,
            discount_bps = excluded.discount_bps,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE commerce_customer_prices.branch_id = excluded.branch_id`
        ).bind(
          rec.id,
          businessId,
          branchId,
          rec.customer_id,
          rec.sku_id,
          rec.category,
          rec.min_qty,
          rec.unit_price_minor,
          rec.discount_bps,
          rec.effective_from,
          rec.effective_to,
          rec.active,
          rec.notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_customer_prices', rec.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    router.get('/api/v2/commerce/customers', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const [custRes, profRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, name, phone, credit_limit_minor, credit_limit_enforced, payment_terms_days, status
           FROM ar_customers
           WHERE business_id = ?
           ORDER BY name ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<Pick<ArCustomerRecord, 'id' | 'name' | 'phone' | 'credit_limit_minor' | 'credit_limit_enforced' | 'payment_terms_days' | 'status'>>(),
        env.DB.prepare(
          'SELECT * FROM commerce_customer_profiles WHERE business_id = ? LIMIT 200'
        )
          .bind(businessId)
          .all<CustomerCommercialProfile>(),
      ]);

      const profMap = new Map((profRes.results || []).map((p) => [p.customer_id, p]));
      const customers = (custRes.results || []).map((c) => ({
        ...c,
        commercial_profile: profMap.get(c.id) || null,
      }));
      return jsonResponse({ ok: true, business_id: businessId, customers });
    });

    router.post('/api/v2/commerce/customers/:id/commercial-profile', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const cust = await env.DB.prepare(
        'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<{ id: string }>();
      if (!cust) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');

      const creditLimitMinor = Math.max(0, cleanInt(body.credit_limit_minor, 0));
      const paymentTermsDays = Math.max(0, cleanInt(body.payment_terms_days, 30));
      const creditHold = body.credit_hold === true || body.credit_hold === 1 ? 1 : 0;
      const tierDiscountBps = Math.max(0, Math.min(10000, cleanInt(body.tier_discount_bps, 0)));
      const nowIso = new Date().toISOString();

      const priceLevelIdInput = cleanText(body.price_level_id, 64);
      const territoryIdInput = cleanText(body.territory_id, 64);
      const repIdInput = cleanText(body.rep_id, 64);

      if (priceLevelIdInput) {
        const lvl = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, priceLevelIdInput)
          .first<{ id: string; branch_id: string }>();
        if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
        if (branchScope !== '__consolidated__' && lvl.branch_id !== branchScope && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
        }
      }
      if (territoryIdInput) {
        const terr = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, territoryIdInput)
          .first<{ id: string; branch_id: string }>();
        if (!terr) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
        if (branchScope !== '__consolidated__' && terr.branch_id !== branchScope && terr.branch_id !== 'main' && terr.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
        }
      }
      if (repIdInput) {
        const rep = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, repIdInput)
          .first<{ id: string; branch_id: string }>();
        if (!rep) throw new GuardError(404, 'REP_NOT_FOUND', 'Sales rep not found.');
        if (branchScope !== '__consolidated__' && rep.branch_id !== branchScope && rep.branch_id !== 'main' && rep.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
        }
      }

      const profile: CustomerCommercialProfile = {
        business_id: businessId,
        customer_id: cust.id,
        price_level_id: priceLevelIdInput,
        territory_id: territoryIdInput,
        rep_id: repIdInput,
        credit_limit_minor: creditLimitMinor,
        payment_terms_days: paymentTermsDays,
        credit_hold: creditHold,
        tier_discount_bps: tierDiscountBps,
        notes: cleanText(body.notes, 200),
        updated_at: nowIso,
      };
      const result = { ok: true, profile };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_customer_profiles (
            business_id, customer_id, price_level_id, territory_id, rep_id,
            credit_limit_minor, payment_terms_days, credit_hold, tier_discount_bps, notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, customer_id) DO UPDATE SET
            price_level_id = excluded.price_level_id,
            territory_id = excluded.territory_id,
            rep_id = excluded.rep_id,
            credit_limit_minor = excluded.credit_limit_minor,
            payment_terms_days = excluded.payment_terms_days,
            credit_hold = excluded.credit_hold,
            tier_discount_bps = excluded.tier_discount_bps,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          cust.id,
          profile.price_level_id,
          profile.territory_id,
          profile.rep_id,
          profile.credit_limit_minor,
          profile.payment_terms_days,
          profile.credit_hold,
          profile.tier_discount_bps,
          profile.notes,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE ar_customers
           SET credit_limit_minor = ?,
               payment_terms_days = ?,
               credit_limit_enforced = 1,
               status = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(
          creditLimitMinor,
          paymentTermsDays,
          creditHold === 1 ? 'ON_HOLD' : 'ACTIVE',
          nowIso,
          businessId,
          cust.id
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_customer_profiles', cust.id, result, nowIso),
      ]);
      return jsonResponse(result);
    });

    // 5. Quote Price Preview (applies price level + customer + volume tier + promos + coupon)
    router.post('/api/v2/commerce/quote-price', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.read', branchId);
      const asOf = cleanIsoDate(body.as_of_date, todayIsoDate());
      const customerId = cleanText(body.customer_id, 64);
      const couponCode = cleanText(body.coupon_code, 40);
      const priceLevelId = cleanText(body.price_level_id, 64);
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        throw new GuardError(400, 'INVALID_LINES', 'At least one line is required to quote.');
      }

      if (customerId) {
        const cust = await env.DB.prepare(
          'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<{ id: string }>();
        if (!cust) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
      }
      if (priceLevelId) {
        const lvl = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
        )
          .bind(businessId, priceLevelId, priceLevelId)
          .first<{ id: string; branch_id: string }>();
        if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
        if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
        }
      }

      const skuIds = rawLines
        .map((l) => (l && typeof l === 'object' ? String((l as Record<string, unknown>).sku_id || '') : ''))
        .filter((s) => Boolean(s) && s !== 'custom');
      const [pricingCtx, skuMap] = await Promise.all([
        loadPricingContext(env.DB, { businessId, branchId, asOfDate: asOf, customerId, couponCode }),
        loadActiveSkusMap(env.DB, businessId, skuIds),
      ]);
      if (
        pricingCtx.coupon &&
        pricingCtx.coupon.branch_id !== branchId &&
        pricingCtx.coupon.branch_id !== 'main' &&
        pricingCtx.coupon.branch_id !== '*'
      ) {
        throw new GuardError(403, 'FORBIDDEN', 'Coupon belongs to another branch.');
      }

      const effectiveLevel = resolveEffectivePriceLevel(pricingCtx.priceLevels, {
        business_id: businessId,
        price_level_id: priceLevelId || pricingCtx.customerProfile?.price_level_id || null,
        as_of_date: asOf,
      });

      const lineInputs: CommerceOrderLineInput[] = rawLines.map((raw) => {
        const r = raw as Record<string, unknown>;
        const rawSkuId = cleanText(r.sku_id, 64);
        if (rawSkuId && rawSkuId !== 'custom' && !skuMap.get(rawSkuId)) {
          throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${rawSkuId}' not found.`);
        }
        const skuId = rawSkuId || 'custom';
        const sku = skuMap.get(skuId);
        return {
          sku_id: skuId,
          sku_name: cleanText(r.sku_name, 120) || sku?.name || skuId,
          category: cleanText(r.category, 64) || sku?.category || 'General',
          qty: Math.max(0.001, cleanNum(r.qty, 1)),
          base_sell_price_minor:
            r.base_sell_price_minor !== undefined
              ? Math.max(0, cleanInt(r.base_sell_price_minor))
              : Math.max(0, cleanInt(sku?.sell_price_minor, 0)),
          unit_cost_minor:
            r.unit_cost_minor !== undefined
              ? Math.max(0, cleanInt(r.unit_cost_minor))
              : Math.max(0, cleanInt(sku?.cost_price_minor, 0)),
          tax_ty_cd: (cleanText(r.tax_ty_cd, 4) || sku?.tax_ty_cd || 'B') as KraTaxTypeCode,
          tax_inclusive: r.tax_inclusive !== false,
          manual_unit_price_minor:
            r.manual_unit_price_minor !== undefined ? cleanInt(r.manual_unit_price_minor) : undefined,
        };
      });

      const quote = priceCommerceOrderLines({
        business_id: businessId,
        as_of_date: asOf,
        lines: lineInputs,
        price_level: effectiveLevel,
        sku_tiers: pricingCtx.skuTiers,
        customer_profile: pricingCtx.customerProfile,
        customer_prices: pricingCtx.customerPrices,
        promotions: pricingCtx.promotions,
        coupon: pricingCtx.coupon,
        customer_coupon_redemptions: pricingCtx.customerCouponRedemptions,
        max_line_discount_bps: pricingCtx.maxDiscountBps,
        promo_stack_allowed: pricingCtx.promoStackAllowed,
      });

      return jsonResponse({ ok: true, price_level: effectiveLevel, quote });
    });

    // 6. Promotions & Coupons (date-bounded)
    router.get('/api/v2/commerce/promotions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
        allowStar: true,
      });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const res =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT * FROM commerce_promotions
               WHERE business_id = ?
               ORDER BY start_date DESC, priority ASC
               LIMIT 120`
            )
              .bind(businessId)
              .all<PromotionRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_promotions
               WHERE business_id = ? AND branch_id IN (?, 'main', '*')
               ORDER BY start_date DESC, priority ASC
               LIMIT 120`
            )
              .bind(businessId, branchScope)
              .all<PromotionRecord>();
      return jsonResponse({ ok: true, business_id: businessId, promotions: res.results || [] });
    });

    router.post('/api/v2/commerce/promotions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.discount', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const promoCode = String(body.promo_code || '').trim().toUpperCase().slice(0, 40);
      const name = cleanText(body.name, 120);
      const promoType = String(body.promo_type || 'PCT_BPS').trim().toUpperCase() as PromotionType;
      const scopeType = String(body.scope_type || 'ALL').trim().toUpperCase() as PromotionScopeType;
      const startDate = cleanIsoDate(body.start_date, todayIsoDate());
      const endDate = cleanIsoDate(body.end_date, startDate);

      if (
        !promoCode ||
        !name ||
        !VALID_PROMO_TYPES.has(promoType) ||
        !VALID_PROMO_SCOPES.has(scopeType) ||
        endDate < startDate
      ) {
        throw new GuardError(400, 'INVALID_PROMOTION', 'promo_code, name, valid type/scope, and end_date >= start_date required.');
      }

      const scopeRef = cleanText(body.scope_ref, 80);
      if (scopeType === 'SKU') {
        if (!scopeRef) {
          throw new GuardError(400, 'INVALID_PROMOTION', 'scope_ref (SKU id or code) is required for SKU scope.');
        }
        const skuRow = await env.DB.prepare(
          'SELECT id FROM vendor_skus WHERE business_id = ? AND (id = ? OR LOWER(sku_code) = LOWER(?)) AND deleted_at IS NULL LIMIT 1'
        )
          .bind(businessId, scopeRef, scopeRef)
          .first<{ id: string }>();
        const listingRow = skuRow
          ? null
          : await env.DB.prepare(
              'SELECT id FROM vendor_listings WHERE vendor_uid = ? AND (id = ? OR LOWER(id) = LOWER(?)) LIMIT 1'
            )
              .bind(businessId, scopeRef, `${businessId}:${scopeRef}`)
              .first<{ id: string }>();
        if (!skuRow && !listingRow) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'Referenced SKU not found.');
        }
      } else if (scopeType === 'PRICE_LEVEL') {
        if (!scopeRef) {
          throw new GuardError(
            400,
            'INVALID_PROMOTION',
            'scope_ref (price level id or code) is required for PRICE_LEVEL scope.'
          );
        }
        const lvlRow = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
        )
          .bind(businessId, scopeRef, scopeRef)
          .first<{ id: string; branch_id: string }>();
        if (!lvlRow) {
          throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Referenced price level not found.');
        }
        if (lvlRow.branch_id !== branchId && lvlRow.branch_id !== 'main' && lvlRow.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Referenced price level belongs to another branch.');
        }
      }

      const promoIdInput = cleanText(body.id, 64);
      const conflictRes = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_promotions WHERE business_id = ? AND (promo_code = ? OR id = ?) LIMIT 5'
      )
        .bind(businessId, promoCode, promoIdInput || '__none__')
        .all<{ id: string; branch_id: string }>();
      for (const existing of conflictRes.results || []) {
        if (existing.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Promotion belongs to another branch.');
        }
      }

      const promo: PromotionRecord = {
        id: promoIdInput || nextId('promo'),
        business_id: businessId,
        branch_id: branchId,
        promo_code: promoCode,
        name,
        promo_type: promoType,
        scope_type: scopeType,
        scope_ref: scopeRef,
        discount_bps: Math.max(0, Math.min(10000, cleanInt(body.discount_bps, 0))),
        discount_minor: Math.max(0, cleanInt(body.discount_minor, 0)),
        buy_qty: Math.max(0, cleanNum(body.buy_qty, 0)),
        get_qty: Math.max(0, cleanNum(body.get_qty, 0)),
        min_qty: Math.max(1, cleanNum(body.min_qty, 1)),
        min_spend_minor: Math.max(0, cleanInt(body.min_spend_minor, 0)),
        max_discount_minor:
          body.max_discount_minor !== null && body.max_discount_minor !== undefined
            ? Math.max(0, cleanInt(body.max_discount_minor, 0))
            : null,
        stackable: body.stackable === true || body.stackable === 1 ? 1 : 0,
        priority: cleanInt(body.priority, 10),
        start_date: startDate,
        end_date: endDate,
        active: body.active === false || body.active === 0 ? 0 : 1,
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
      };
      const nowIso = new Date().toISOString();
      const result = { ok: true, promotion: promo };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_promotions (
            id, business_id, branch_id, promo_code, name, promo_type, scope_type, scope_ref,
            discount_bps, discount_minor, buy_qty, get_qty, min_qty, min_spend_minor, max_discount_minor,
            stackable, priority, start_date, end_date, active, verification_status,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, promo_code) DO UPDATE SET
            name = excluded.name,
            promo_type = excluded.promo_type,
            scope_type = excluded.scope_type,
            scope_ref = excluded.scope_ref,
            discount_bps = excluded.discount_bps,
            discount_minor = excluded.discount_minor,
            buy_qty = excluded.buy_qty,
            get_qty = excluded.get_qty,
            min_qty = excluded.min_qty,
            min_spend_minor = excluded.min_spend_minor,
            max_discount_minor = excluded.max_discount_minor,
            stackable = excluded.stackable,
            priority = excluded.priority,
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            active = excluded.active,
            updated_at = excluded.updated_at
          WHERE commerce_promotions.branch_id = excluded.branch_id`
        ).bind(
          promo.id,
          businessId,
          branchId,
          promo.promo_code,
          promo.name,
          promo.promo_type,
          promo.scope_type,
          promo.scope_ref,
          promo.discount_bps,
          promo.discount_minor,
          promo.buy_qty,
          promo.get_qty,
          promo.min_qty,
          promo.min_spend_minor,
          promo.max_discount_minor,
          promo.stackable,
          promo.priority,
          promo.start_date,
          promo.end_date,
          promo.active,
          promo.verification_status,
          idempotencyKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_promotions', promo.id, result, nowIso),
      ]);
      await syncVendorListingsForPublishSwitch(env.DB, businessId, branchId).catch(() => undefined);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/commerce/promotions/toggle', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.discount', branchId);
      const promoId = cleanText(body.id, 64);
      const active = body.active === false || body.active === 0 ? 0 : 1;
      if (!promoId) {
        throw new GuardError(400, 'INVALID_PROMOTION', 'Promotion id is required.');
      }
      const existing = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_promotions WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, promoId)
        .first<{ id: string; branch_id: string }>();
      if (!existing) {
        throw new GuardError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
      }
      if (existing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Promotion belongs to another branch.');
      }
      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        'UPDATE commerce_promotions SET active = ?, updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?'
      )
        .bind(active, nowIso, businessId, promoId, branchId)
        .run();
      await syncVendorListingsForPublishSwitch(env.DB, businessId, branchId).catch(() => undefined);
      return jsonResponse({ ok: true, id: promoId, active });
    });

    router.get('/api/v2/commerce/coupons', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
        allowStar: true,
      });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const res =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT * FROM commerce_coupons
               WHERE business_id = ?
               ORDER BY start_date DESC, created_at DESC
               LIMIT 120`
            )
              .bind(businessId)
              .all<CouponRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_coupons
               WHERE business_id = ? AND branch_id IN (?, 'main', '*')
               ORDER BY start_date DESC, created_at DESC
               LIMIT 120`
            )
              .bind(businessId, branchScope)
              .all<CouponRecord>();
      return jsonResponse({ ok: true, business_id: businessId, coupons: res.results || [] });
    });

    router.post('/api/v2/commerce/coupons', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.discount', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const couponCode = String(body.coupon_code || '').trim().toUpperCase().slice(0, 40);
      const name = cleanText(body.name, 120);
      const discountType = body.discount_type === 'FIXED_MINOR' ? 'FIXED_MINOR' : 'PCT_BPS';
      const startDate = cleanIsoDate(body.start_date, todayIsoDate());
      const endDate = cleanIsoDate(body.end_date, startDate);

      if (!couponCode || !name || endDate < startDate) {
        throw new GuardError(400, 'INVALID_COUPON', 'coupon_code, name, and end_date >= start_date are required.');
      }

      const couponIdInput = cleanText(body.id, 64);
      const conflictRes = await env.DB.prepare(
        'SELECT id, branch_id FROM commerce_coupons WHERE business_id = ? AND (coupon_code = ? OR id = ?) LIMIT 5'
      )
        .bind(businessId, couponCode, couponIdInput || '__none__')
        .all<{ id: string; branch_id: string }>();
      for (const existing of conflictRes.results || []) {
        if (existing.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Coupon belongs to another branch.');
        }
      }

      const coupon: CouponRecord = {
        id: couponIdInput || nextId('cpn'),
        business_id: businessId,
        branch_id: branchId,
        coupon_code: couponCode,
        name,
        discount_type: discountType,
        discount_bps: Math.max(0, Math.min(10000, cleanInt(body.discount_bps, 0))),
        discount_minor: Math.max(0, cleanInt(body.discount_minor, 0)),
        min_order_minor: Math.max(0, cleanInt(body.min_order_minor, 0)),
        max_discount_minor:
          body.max_discount_minor !== null && body.max_discount_minor !== undefined
            ? Math.max(0, cleanInt(body.max_discount_minor, 0))
            : null,
        max_uses:
          body.max_uses !== null && body.max_uses !== undefined
            ? Math.max(1, cleanInt(body.max_uses, 1))
            : null,
        per_customer_limit: Math.max(1, cleanInt(body.per_customer_limit, 1)),
        uses_count: 0,
        start_date: startDate,
        end_date: endDate,
        active: body.active === false || body.active === 0 ? 0 : 1,
      };
      const nowIso = new Date().toISOString();
      const result = { ok: true, coupon };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_coupons (
            id, business_id, branch_id, coupon_code, name, discount_type, discount_bps, discount_minor,
            min_order_minor, max_discount_minor, max_uses, per_customer_limit, uses_count,
            start_date, end_date, active, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, coupon_code) DO UPDATE SET
            name = excluded.name,
            discount_type = excluded.discount_type,
            discount_bps = excluded.discount_bps,
            discount_minor = excluded.discount_minor,
            min_order_minor = excluded.min_order_minor,
            max_discount_minor = excluded.max_discount_minor,
            max_uses = excluded.max_uses,
            per_customer_limit = excluded.per_customer_limit,
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            active = excluded.active,
            updated_at = excluded.updated_at
          WHERE commerce_coupons.branch_id = excluded.branch_id`
        ).bind(
          coupon.id,
          businessId,
          branchId,
          coupon.coupon_code,
          coupon.name,
          coupon.discount_type,
          coupon.discount_bps,
          coupon.discount_minor,
          coupon.min_order_minor,
          coupon.max_discount_minor,
          coupon.max_uses,
          coupon.per_customer_limit,
          coupon.start_date,
          coupon.end_date,
          coupon.active,
          idempotencyKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_coupons', coupon.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/commerce/coupons/validate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id !== undefined ? resolveBranchId(ctx, body.branch_id) : resolveBranchId(ctx, undefined);
      requirePermission(ctx, 'sales.read', branchId);
      const couponCode = String(body.coupon_code || '').trim().toUpperCase();
      const subtotalMinor = Math.max(0, cleanInt(body.order_subtotal_minor, 0));
      const asOf = cleanIsoDate(body.as_of_date, todayIsoDate());
      const customerId = cleanText(body.customer_id, 64);

      if (customerId) {
        const cust = await env.DB.prepare(
          'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<{ id: string }>();
        if (!cust) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
      }

      const coupon = await env.DB.prepare(
        'SELECT * FROM commerce_coupons WHERE business_id = ? AND UPPER(coupon_code) = ? LIMIT 1'
      )
        .bind(businessId, couponCode)
        .first<CouponRecord>();

      if (coupon && coupon.branch_id !== 'main' && coupon.branch_id !== '*') {
        const couponBranch = resolveBranchId(ctx, coupon.branch_id);
        if (body.branch_id !== undefined && couponBranch !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Coupon belongs to another branch.');
        }
      }

      let custUses = 0;
      if (coupon && customerId) {
        const row = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM commerce_coupon_redemptions WHERE business_id = ? AND coupon_id = ? AND customer_id = ?'
        )
          .bind(businessId, coupon.id, customerId)
          .first<{ cnt: number }>();
        custUses = Number(row?.cnt || 0);
      }

      const evaluation = evaluateCouponEligibility(coupon, {
        order_subtotal_minor: subtotalMinor,
        as_of_date: asOf,
        customer_redemptions_count: custUses,
      });
      return jsonResponse({ ok: true, coupon: coupon || null, ...evaluation });
    });

    // 7. Commerce Orders (Checkout with Pricing + Loyalty + Gift Card + Layaway + Credit + Fulfilment + Commissions)
    router.get('/api/v2/commerce/orders', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const [ordersRes, linesRes] =
        branchScope === '__consolidated__'
          ? await Promise.all([
              env.DB.prepare(
                `SELECT * FROM commerce_orders
                 WHERE business_id = ?
                 ORDER BY order_date DESC, created_at DESC
                 LIMIT 80`
              )
                .bind(businessId)
                .all<CommerceOrderRecord>(),
              env.DB.prepare(
                `SELECT ol.* FROM commerce_order_lines ol
                 INNER JOIN commerce_orders o ON o.business_id = ol.business_id AND o.id = ol.order_id
                 WHERE ol.business_id = ?
                 ORDER BY o.order_date DESC, ol.line_no ASC
                 LIMIT 300`
              )
                .bind(businessId)
                .all<Record<string, unknown>>(),
            ])
          : await Promise.all([
              env.DB.prepare(
                `SELECT * FROM commerce_orders
                 WHERE business_id = ? AND branch_id = ?
                 ORDER BY order_date DESC, created_at DESC
                 LIMIT 80`
              )
                .bind(businessId, branchScope)
                .all<CommerceOrderRecord>(),
              env.DB.prepare(
                `SELECT ol.* FROM commerce_order_lines ol
                 INNER JOIN commerce_orders o ON o.business_id = ol.business_id AND o.id = ol.order_id
                 WHERE ol.business_id = ? AND o.branch_id = ?
                 ORDER BY o.order_date DESC, ol.line_no ASC
                 LIMIT 300`
              )
                .bind(businessId, branchScope)
                .all<Record<string, unknown>>(),
            ]);

      const linesByOrder = new Map<string, Record<string, unknown>[]>();
      for (const ln of linesRes.results || []) {
        const oid = String(ln.order_id);
        const arr = linesByOrder.get(oid) || [];
        arr.push(ln);
        linesByOrder.set(oid, arr);
      }
      const orders = (ordersRes.results || []).map((o) => ({
        ...o,
        lines: linesByOrder.get(o.id) || [],
      }));
      return jsonResponse({ ok: true, business_id: businessId, orders });
    });

    router.post('/api/v2/commerce/orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        throw new GuardError(400, 'INVALID_ORDER', 'At least one order line is required.');
      }

      const rawChannel = String(body.channel || 'RETAIL').trim().toUpperCase() as CommerceOrderChannel;
      const channel: CommerceOrderChannel = VALID_CHANNELS.has(rawChannel) ? rawChannel : 'RETAIL';
      const orderDate = cleanIsoDate(body.order_date, todayIsoDate());
      const customerId = cleanText(body.customer_id, 64);
      const customerName = cleanText(body.customer_name, 100);
      const priceLevelId = cleanText(body.price_level_id, 64);
      const repId = cleanText(body.rep_id, 64);
      const territoryId = cleanText(body.territory_id, 64);
      const couponCode = cleanText(body.coupon_code, 40);
      const paymentMethod = (cleanText(body.payment_method, 24) || 'cash').toLowerCase();
      const actorUid = effectiveActorUid(ctx);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const nowIso = new Date().toISOString();

      if (customerId) {
        const cust = await env.DB.prepare(
          'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<{ id: string }>();
        if (!cust) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
      }
      if (priceLevelId) {
        const lvl = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_price_levels WHERE business_id = ? AND (id = ? OR UPPER(level_code) = UPPER(?)) LIMIT 1'
        )
          .bind(businessId, priceLevelId, priceLevelId)
          .first<{ id: string; branch_id: string }>();
        if (!lvl) throw new GuardError(404, 'PRICE_LEVEL_NOT_FOUND', 'Price level not found.');
        if (lvl.branch_id !== branchId && lvl.branch_id !== 'main' && lvl.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Price level belongs to another branch.');
        }
      }
      if (repId) {
        const rep = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_sales_reps WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, repId)
          .first<{ id: string; branch_id: string }>();
        if (!rep) throw new GuardError(404, 'REP_NOT_FOUND', 'Sales rep not found.');
        if (rep.branch_id !== branchId && rep.branch_id !== 'main' && rep.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Sales rep belongs to another branch.');
        }
      }
      if (territoryId) {
        const terr = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_sales_territories WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, territoryId)
          .first<{ id: string; branch_id: string }>();
        if (!terr) throw new GuardError(404, 'TERRITORY_NOT_FOUND', 'Sales territory not found.');
        if (terr.branch_id !== branchId && terr.branch_id !== 'main' && terr.branch_id !== '*') {
          throw new GuardError(403, 'FORBIDDEN', 'Sales territory belongs to another branch.');
        }
      }

      await ensureCommerceCoaAccounts(env.DB, businessId);
      const skuIds = rawLines
        .map((l) => (l && typeof l === 'object' ? String((l as Record<string, unknown>).sku_id || '') : ''))
        .filter(Boolean);

      const [pricingCtx, skuMap] = await Promise.all([
        loadPricingContext(env.DB, { businessId, branchId, asOfDate: orderDate, customerId, couponCode }),
        loadActiveSkusMap(env.DB, businessId, skuIds),
      ]);
      if (
        pricingCtx.coupon &&
        pricingCtx.coupon.branch_id !== branchId &&
        pricingCtx.coupon.branch_id !== 'main' &&
        pricingCtx.coupon.branch_id !== '*'
      ) {
        throw new GuardError(403, 'FORBIDDEN', 'Coupon belongs to another branch.');
      }

      const effectiveLevel = resolveEffectivePriceLevel(pricingCtx.priceLevels, {
        business_id: businessId,
        price_level_id: priceLevelId || pricingCtx.customerProfile?.price_level_id || null,
        as_of_date: orderDate,
      });

      const orderId = nextId('cord');
      const orderNo = cleanText(body.order_no, 40) || makeDocNo('ORD');
      const stmts: D1Statement[] = [];
      const lineInputs: CommerceOrderLineInput[] = [];

      try {
        const validatedLines: Array<{
          raw: Record<string, unknown>;
          skuId: string;
          qty: number;
          sku: NonNullable<ReturnType<typeof skuMap.get>>;
          lineNo: number;
        }> = [];
        for (let i = 0; i < rawLines.length; i += 1) {
          const raw = rawLines[i] as Record<string, unknown>;
          const skuId = cleanText(raw.sku_id, 64);
          const qty = cleanNum(raw.qty, 0);
          if (!skuId || qty <= 0) {
            throw new GuardError(400, 'INVALID_LINE', 'Each order line requires sku_id and qty > 0.');
          }
          const sku = skuMap.get(skuId);
          if (!sku) {
            throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${skuId}' not found.`);
          }
          validatedLines.push({ raw, skuId, qty, sku, lineNo: i + 1 });
        }

        const issueBatch = await issueSkuStockForOperations(env.DB, {
          businessId,
          branchId,
          warehouseId,
          issueDate: orderDate,
          actorUid,
          nowIso,
          operations: validatedLines.map((line) => ({
            skuId: line.skuId,
            qty: line.qty,
            issueId: `${orderId}_l${line.lineNo}`,
          })),
        });
        stmts.push(...issueBatch.persist_statements);

        for (let i = 0; i < validatedLines.length; i += 1) {
          const line = validatedLines[i];
          const issueRes = issueBatch.results[i];
          lineInputs.push({
            sku_id: line.skuId,
            sku_name: line.sku.name,
            category: line.sku.category,
            qty: line.qty,
            base_sell_price_minor: Math.max(0, cleanInt(line.sku.sell_price_minor, 0)),
            unit_cost_minor: issueRes.unit_cost_minor,
            tax_ty_cd: (cleanText(line.raw.tax_ty_cd, 4) || line.sku.tax_ty_cd || 'B') as KraTaxTypeCode,
            tax_inclusive: line.raw.tax_inclusive !== false,
            manual_unit_price_minor:
              line.raw.manual_unit_price_minor !== undefined
                ? cleanInt(line.raw.manual_unit_price_minor)
                : undefined,
          });
        }

        const quote = priceCommerceOrderLines({
          business_id: businessId,
          as_of_date: orderDate,
          lines: lineInputs,
          price_level: effectiveLevel,
          sku_tiers: pricingCtx.skuTiers,
          customer_profile: pricingCtx.customerProfile,
          customer_prices: pricingCtx.customerPrices,
          promotions: pricingCtx.promotions,
          coupon: pricingCtx.coupon,
          customer_coupon_redemptions: pricingCtx.customerCouponRedemptions,
          max_line_discount_bps: pricingCtx.maxDiscountBps,
          promo_stack_allowed: pricingCtx.promoStackAllowed,
        });

        if (couponCode && !quote.coupon_valid) {
          throw new GuardError(400, 'INVALID_COUPON', quote.coupon_reason || 'Coupon is invalid.');
        }

        if (quote.coupon_valid && pricingCtx.coupon) {
          stmts.push(
            env.DB.prepare(
              'UPDATE commerce_coupons SET uses_count = uses_count + 1, updated_at = ? WHERE business_id = ? AND id = ?'
            ).bind(nowIso, businessId, pricingCtx.coupon.id),
            env.DB.prepare(
              `INSERT INTO commerce_coupon_redemptions (
                id, business_id, coupon_id, customer_id, order_id, discount_minor, redeemed_at, idempotency_key
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('cred'),
              businessId,
              pricingCtx.coupon.id,
              customerId,
              orderId,
              quote.coupon_discount_minor,
              nowIso,
              `${idempotencyKey}:cpn`
            )
          );
        }

        // Loyalty Redemption + Earn
        let loyaltyRedeemedPoints = Math.max(0, cleanInt(body.loyalty_redeem_points, 0));
        let loyaltyRedeemMinor = 0;
        let loyaltyEarnedPoints = 0;
        let loyaltyJournalId: string | null = null;
        let loyaltyContext: Awaited<ReturnType<typeof loadCrmLoyaltyContext>> | null = null;

        if (loyaltyRedeemedPoints > 0 && !customerId) {
          throw new GuardError(
            400,
            'CUSTOMER_REQUIRED',
            'Select a customer account to redeem loyalty points.'
          );
        }

        if (customerId) {
          loyaltyContext = await loadCrmLoyaltyContext(env.DB, businessId, customerId);
          const loyaltyRule = resolveEffectiveLoyaltyRule(loyaltyContext.rules, orderDate);
          if (loyaltyRedeemedPoints > 0) {
            if (!loyaltyRule) {
              throw new GuardError(400, 'LOYALTY_UNAVAILABLE', 'No active loyalty policy configured.');
            }
            const redCheck = validateLoyaltyRedemption({
              rule: loyaltyRule,
              currentBalance: loyaltyContext.currentPoints,
              pointsToRedeem: loyaltyRedeemedPoints,
              targetAmountMinor: quote.total_minor,
            });
            loyaltyRedeemMinor = redCheck.monetary_value_minor;
            stmts.push(
              env.DB.prepare(
                `INSERT INTO loyalty_accounts (
                  business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
                ) VALUES (?, ?, 0, 0, ?, 'STANDARD', ?)
                ON CONFLICT(business_id, customer_id) DO UPDATE SET
                  points_balance = MAX(0, points_balance - ?),
                  lifetime_redeemed = lifetime_redeemed + ?,
                  updated_at = excluded.updated_at`
              ).bind(
                businessId,
                customerId,
                loyaltyRedeemedPoints,
                nowIso,
                loyaltyRedeemedPoints,
                loyaltyRedeemedPoints
              )
            );
          }
        } else {
          loyaltyRedeemedPoints = 0;
        }

        // Gift Card Application
        const giftCardIdInput = cleanText(body.gift_card_id, 64);
        const giftCardCodeInput = cleanText(body.gift_card_code, 48);
        let giftCardId: string | null = null;
        let giftCardAppliedMinor = Math.max(0, cleanInt(body.gift_card_applied_minor, 0));

        if ((giftCardIdInput || giftCardCodeInput) && giftCardAppliedMinor > 0) {
          const gc = giftCardIdInput
            ? await env.DB.prepare('SELECT * FROM gift_cards WHERE business_id = ? AND id = ? LIMIT 1')
                .bind(businessId, giftCardIdInput)
                .first<GiftCardRecord>()
            : await env.DB.prepare('SELECT * FROM gift_cards WHERE business_id = ? AND UPPER(card_code) = ? LIMIT 1')
                .bind(businessId, giftCardCodeInput!.toUpperCase())
                .first<GiftCardRecord>();
          if (!gc || gc.status !== 'ACTIVE') {
            throw new GuardError(400, 'INVALID_GIFT_CARD', 'Gift card not found or not ACTIVE.');
          }
          if (gc.expiry_date && gc.expiry_date < orderDate) {
            throw new GuardError(400, 'EXPIRED_GIFT_CARD', 'Gift card has expired.');
          }
          const maxRemainingAfterLoyalty = Math.max(0, quote.total_minor - loyaltyRedeemMinor);
          giftCardAppliedMinor = Math.min(giftCardAppliedMinor, maxRemainingAfterLoyalty);
          if (giftCardAppliedMinor > gc.current_balance_minor) {
            throw new GuardError(409, 'INSUFFICIENT_GIFT_CARD', 'Gift card balance is insufficient.');
          }
          giftCardId = gc.id;
          const balanceAfter = gc.current_balance_minor - giftCardAppliedMinor;
          stmts.push(
            env.DB.prepare(
              `UPDATE gift_cards
               SET current_balance_minor = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(balanceAfter, balanceAfter <= 0 ? 'DEPLETED' : 'ACTIVE', nowIso, businessId, gc.id),
            env.DB.prepare(
              `INSERT INTO gift_card_transactions (
                id, business_id, branch_id, gift_card_id, txn_type, amount_minor,
                balance_after_minor, payment_method, invoice_id, note, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, 'REDEEM', ?, ?, 'gift_card', ?, ?, ?, ?, ?)`
            ).bind(
              nextId('gctx'),
              businessId,
              branchId,
              gc.id,
              giftCardAppliedMinor,
              balanceAfter,
              orderId,
              `Redeemed on ${orderNo}`,
              `${idempotencyKey}:gc`,
              actorUid,
              nowIso
            )
          );
        } else {
          giftCardAppliedMinor = 0;
        }

        // Layaway Deposit Application
        const layawayIdInput = cleanText(body.layaway_id, 64);
        let layawayId: string | null = null;
        let layawayAppliedMinor = Math.max(0, cleanInt(body.layaway_applied_minor, 0));
        if (layawayIdInput && layawayAppliedMinor > 0) {
          const lay = await env.DB.prepare(
            'SELECT * FROM layaway_plans WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, layawayIdInput)
            .first<LayawayPlanRecord & { branch_id?: string }>();
          if (!lay || lay.status !== 'ACTIVE') {
            throw new GuardError(400, 'INVALID_LAYAWAY', 'Layaway plan not found or not ACTIVE.');
          }
          if (lay.branch_id && lay.branch_id !== branchId && lay.branch_id !== 'main') {
            throw new GuardError(403, 'FORBIDDEN', 'Layaway plan belongs to another branch.');
          }
          if (customerId && lay.customer_id && lay.customer_id !== customerId) {
            throw new GuardError(400, 'INVALID_LAYAWAY', 'Layaway plan belongs to a different customer.');
          }
          const maxRemainingAfterGc = Math.max(
            0,
            quote.total_minor - loyaltyRedeemMinor - giftCardAppliedMinor
          );
          layawayAppliedMinor = Math.min(layawayAppliedMinor, lay.deposit_paid_minor, maxRemainingAfterGc);
          layawayId = lay.id;
          stmts.push(
            env.DB.prepare(
              `UPDATE layaway_plans
               SET status = 'COMPLETED', balance_minor = 0, order_id = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(orderId, nowIso, businessId, lay.id)
          );
        } else {
          layawayAppliedMinor = 0;
        }

        const cashSettledMinor = Math.max(
          0,
          quote.total_minor - loyaltyRedeemMinor - giftCardAppliedMinor - layawayAppliedMinor
        );

        let termsDays = pricingCtx.customerProfile?.payment_terms_days ?? 30;
        if (paymentMethod === 'credit' && cashSettledMinor > 0) {
          const creditCheck = await assertPosCreditLimitAllowed(env.DB, {
            businessId,
            branchId,
            customerId,
            customerName,
            newCreditAmountMinor: cashSettledMinor,
            asOfDate: orderDate,
            actorUid,
            throwOnBlock: true,
          });
          if (creditCheck.customer?.payment_terms_days !== undefined) {
            termsDays = creditCheck.customer.payment_terms_days;
          }
        }

        // Post main balanced Commerce Sale journal
        const saleJournalInput = buildCommerceSaleJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          order_id: orderId,
          order_no: orderNo,
          order_date: orderDate,
          payment_method: paymentMethod,
          taxable_minor: quote.taxable_minor,
          tax_minor: quote.tax_minor,
          total_minor: quote.total_minor,
          promo_and_coupon_minor: quote.promo_discount_minor + quote.coupon_discount_minor,
          loyalty_redeem_minor: loyaltyRedeemMinor,
          gift_card_applied_minor: giftCardAppliedMinor,
          layaway_applied_minor: layawayAppliedMinor,
          cash_settled_minor: cashSettledMinor,
          cogs_minor: quote.cogs_minor,
          actor_uid: actorUid,
        });
        const builtSaleJournal = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          saleJournalInput,
          `${idempotencyKey}:sale`
        );
        stmts.push(...builtSaleJournal.statements);

        if (customerId && loyaltyRedeemedPoints > 0) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO loyalty_transactions (
                id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
                reference_type, reference_id, journal_id, note, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, 'REDEEM', ?, ?, 'COMMERCE_ORDER', ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('ltx'),
              businessId,
              branchId,
              customerId,
              -loyaltyRedeemedPoints,
              loyaltyRedeemMinor,
              orderId,
              builtSaleJournal.journal_id,
              `Redeemed on ${orderNo}`,
              `${idempotencyKey}:loy_red`,
              actorUid,
              nowIso
            )
          );
        }

        // AR Invoice if Credit order
        let arInvoiceId: string | null = null;
        if (paymentMethod === 'credit' && cashSettledMinor > 0 && customerId) {
          arInvoiceId = nextId('ari');
          const ratio = quote.total_minor > 0 ? cashSettledMinor / quote.total_minor : 1;
          const arTax = Math.round(quote.tax_minor * ratio);
          const arSub = cashSettledMinor - arTax;
          stmts.push(
            buildArInvoiceInsertStatement(env.DB, {
              businessId,
              legalEntityId,
              branchId,
              customerId,
              invoiceId: arInvoiceId,
              invoiceNo: makeDocNo('CINV'),
              invoiceDate: orderDate,
              termsDays,
              subtotalMinor: arSub,
              taxMinor: arTax,
              totalMinor: cashSettledMinor,
              sourceSaleId: orderId,
              journalId: builtSaleJournal.journal_id,
              idempotencyKey: `${idempotencyKey}:ar`,
              notes: `Commerce credit order ${orderNo}`,
              actorUid,
              nowIso,
            })
          );
        }

        // Earn Loyalty Points on net cash/AR settled value
        if (customerId && loyaltyContext && cashSettledMinor > 0 && body.earn_loyalty !== false) {
          const loyaltyRule = resolveEffectiveLoyaltyRule(loyaltyContext.rules, orderDate);
          if (loyaltyRule) {
            const earnCalc = computeLoyaltyEarnPoints({
              spendMinor: cashSettledMinor,
              rule: loyaltyRule,
            });
            loyaltyEarnedPoints = earnCalc.points;
            if (loyaltyEarnedPoints > 0) {
              const liabilityMinor = earnCalc.monetary_value_minor;
              if (liabilityMinor > 0) {
                const loyJ = buildLoyaltyAccrualJournalInput({
                  business_id: businessId,
                  legal_entity_id: legalEntityId,
                  branch_id: branchId,
                  txn_id: `${orderId}_loy`,
                  entry_date: orderDate,
                  customer_id: customerId,
                  customer_name: customerName || customerId,
                  points: loyaltyEarnedPoints,
                  monetary_value_minor: liabilityMinor,
                  created_by: actorUid,
                });
                const builtLoyJ = await buildJournalStatementsForBusiness(
                  env.DB,
                  businessId,
                  loyJ,
                  `${idempotencyKey}:loy_earn`
                );
                loyaltyJournalId = builtLoyJ.journal_id;
                stmts.push(...builtLoyJ.statements);
              }
              const earnExpiresAt =
                loyaltyRule.points_expiry_days > 0
                  ? addIsoDays(orderDate, loyaltyRule.points_expiry_days)
                  : null;
              stmts.push(
                env.DB.prepare(
                  `INSERT INTO loyalty_accounts (
                    business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
                  ) VALUES (?, ?, ?, ?, 0, 'STANDARD', ?)
                  ON CONFLICT(business_id, customer_id) DO UPDATE SET
                    points_balance = points_balance + excluded.points_balance,
                    lifetime_earned = lifetime_earned + excluded.lifetime_earned,
                    updated_at = excluded.updated_at`
                ).bind(businessId, customerId, loyaltyEarnedPoints, loyaltyEarnedPoints, nowIso),
                env.DB.prepare(
                  `INSERT INTO loyalty_transactions (
                    id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
                    reference_type, reference_id, journal_id, expires_at, note, idempotency_key, created_by, created_at
                  ) VALUES (?, ?, ?, ?, 'EARN', ?, ?, 'COMMERCE_ORDER', ?, ?, ?, ?, ?, ?, ?)`
                ).bind(
                  nextId('ltx'),
                  businessId,
                  branchId,
                  customerId,
                  loyaltyEarnedPoints,
                  loyaltyEarnedPoints * Math.max(0, loyaltyRule.redeem_minor_per_point),
                  orderId,
                  loyaltyJournalId,
                  earnExpiresAt,
                  `Earned on ${orderNo}`,
                  `${idempotencyKey}:loy_earn_tx`,
                  actorUid,
                  nowIso
                )
              );
            }
          }
        }

        // Salesperson Commission Accrual
        const effectiveRepId = repId || pricingCtx.customerProfile?.rep_id || null;
        const effectiveTerritoryId = territoryId || pricingCtx.customerProfile?.territory_id || null;
        let commissionMinor = 0;
        let commissionJournalId: string | null = null;
        if (effectiveRepId) {
          const comm = await prepareRepCommissionAccrual(env.DB, {
            businessId,
            legalEntityId,
            branchId,
            repId: effectiveRepId,
            territoryId: effectiveTerritoryId,
            priceLevelId: effectiveLevel?.id || null,
            sourceType: 'ORDER',
            sourceId: orderId,
            sourceRef: orderNo,
            orderDate,
            netSalesMinor: quote.taxable_minor,
            grossMarginMinor: quote.gross_margin_minor,
            actorUid,
            idempotencyKey,
            nowIso,
          });
          commissionMinor = comm.commissionMinor;
          commissionJournalId = comm.journalId;
          stmts.push(...comm.statements);
        }

        const fulfillmentStatus = body.immediate_fulfillment === true ? 'FULFILLED' : 'PENDING';
        const orderRecord: CommerceOrderRecord = {
          id: orderId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          order_no: orderNo,
          channel,
          order_date: orderDate,
          customer_id: customerId,
          customer_name: customerName,
          price_level_id: effectiveLevel?.id || null,
          territory_id: effectiveTerritoryId,
          rep_id: effectiveRepId,
          coupon_id: quote.coupon_valid && pricingCtx.coupon ? pricingCtx.coupon.id : null,
          coupon_code: quote.coupon_valid && pricingCtx.coupon ? pricingCtx.coupon.coupon_code : null,
          payment_method: paymentMethod,
          status: 'COMPLETED',
          fulfillment_status: fulfillmentStatus,
          pick_list_id: null,
          ar_invoice_id: arInvoiceId,
          gross_subtotal_minor: quote.gross_subtotal_minor,
          tier_discount_minor: quote.tier_discount_minor,
          promo_discount_minor: quote.promo_discount_minor,
          coupon_discount_minor: quote.coupon_discount_minor,
          loyalty_redeemed_points: loyaltyRedeemedPoints,
          loyalty_redeem_minor: loyaltyRedeemMinor,
          gift_card_id: giftCardId,
          gift_card_applied_minor: giftCardAppliedMinor,
          layaway_id: layawayId,
          layaway_applied_minor: layawayAppliedMinor,
          taxable_minor: quote.taxable_minor,
          tax_minor: quote.tax_minor,
          total_minor: quote.total_minor,
          cash_settled_minor: cashSettledMinor,
          cogs_minor: quote.cogs_minor,
          gross_margin_minor: quote.gross_margin_minor,
          loyalty_earned_points: loyaltyEarnedPoints,
          commission_minor: commissionMinor,
          journal_id: builtSaleJournal.journal_id,
          created_at: nowIso,
        };

        stmts.push(
          env.DB.prepare(
            `INSERT INTO commerce_orders (
              id, business_id, branch_id, warehouse_id, order_no, channel, order_date,
              customer_id, customer_name, price_level_id, territory_id, rep_id, coupon_id, coupon_code,
              payment_method, status, fulfillment_status, ar_invoice_id,
              gross_subtotal_minor, tier_discount_minor, promo_discount_minor, coupon_discount_minor,
              loyalty_redeemed_points, loyalty_redeem_minor, gift_card_id, gift_card_applied_minor,
              layaway_id, layaway_applied_minor, taxable_minor, tax_minor, total_minor, cash_settled_minor,
              cogs_minor, gross_margin_minor, loyalty_earned_points, commission_minor,
              journal_id, loyalty_journal_id, commission_journal_id, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            orderRecord.id,
            businessId,
            branchId,
            warehouseId,
            orderRecord.order_no,
            orderRecord.channel,
            orderRecord.order_date,
            orderRecord.customer_id,
            orderRecord.customer_name,
            orderRecord.price_level_id,
            orderRecord.territory_id,
            orderRecord.rep_id,
            orderRecord.coupon_id,
            orderRecord.coupon_code,
            orderRecord.payment_method,
            orderRecord.fulfillment_status,
            orderRecord.ar_invoice_id,
            orderRecord.gross_subtotal_minor,
            orderRecord.tier_discount_minor,
            orderRecord.promo_discount_minor,
            orderRecord.coupon_discount_minor,
            orderRecord.loyalty_redeemed_points,
            orderRecord.loyalty_redeem_minor,
            orderRecord.gift_card_id,
            orderRecord.gift_card_applied_minor,
            orderRecord.layaway_id,
            orderRecord.layaway_applied_minor,
            orderRecord.taxable_minor,
            orderRecord.tax_minor,
            orderRecord.total_minor,
            orderRecord.cash_settled_minor,
            orderRecord.cogs_minor,
            orderRecord.gross_margin_minor,
            orderRecord.loyalty_earned_points,
            orderRecord.commission_minor,
            orderRecord.journal_id,
            loyaltyJournalId,
            commissionJournalId,
            cleanText(body.notes, 200),
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );

        for (let i = 0; i < quote.lines.length; i += 1) {
          const ln = quote.lines[i];
          stmts.push(
            env.DB.prepare(
              `INSERT INTO commerce_order_lines (
                id, business_id, order_id, line_no, sku_id, sku_name, category, qty,
                base_unit_price_minor, resolved_unit_price_minor, tier_discount_minor,
                promo_discount_minor, line_net_minor, tax_ty_cd, tax_inclusive, rate_bps,
                taxable_minor, tax_minor, total_minor, unit_cost_minor, cogs_minor,
                margin_minor, pricing_source, promo_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('col'),
              businessId,
              orderId,
              i + 1,
              ln.sku_id,
              ln.sku_name,
              ln.category,
              ln.qty,
              ln.base_unit_price_minor,
              ln.resolved_unit_price_minor,
              ln.tier_discount_minor,
              ln.promo_discount_minor,
              ln.line_net_minor,
              ln.tax_ty_cd,
              ln.tax_inclusive,
              ln.rate_bps,
              ln.taxable_minor,
              ln.tax_minor,
              ln.total_minor,
              ln.unit_cost_minor,
              ln.cogs_minor,
              ln.margin_minor,
              ln.pricing_source,
              ln.promo_id
            )
          );
        }

        const result = { ok: true, order: { ...orderRecord, lines: quote.lines } };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_orders', orderId, result, nowIso)
        );

        await runBatches(env.DB, stmts);
        await enqueueAnalyticsAggregateJob(env.DB, {
          event_type: 'COMMERCE_ORDER_POSTED',
          event_id: orderId,
          business_id: businessId,
          branch_id: branchId,
          business_date: orderDate,
          lines: quote.lines.map((ln) => ({
            sku_id: ln.sku_id,
            sku_name: ln.sku_name,
            category: ln.category,
            qty: ln.qty,
            revenue_minor: ln.total_minor,
            cogs_minor: ln.cogs_minor,
            discount_minor: ln.tier_discount_minor + ln.promo_discount_minor,
            tax_minor: ln.tax_minor,
            gross_profit_minor: ln.margin_minor,
          })),
          cash:
            cashSettledMinor > 0
              ? {
                  cash_in_minor: paymentMethod === 'cash' ? cashSettledMinor : 0,
                  mpesa_in_minor: paymentMethod === 'mpesa' ? cashSettledMinor : 0,
                  card_in_minor: paymentMethod === 'card' ? cashSettledMinor : 0,
                  bank_in_minor:
                    paymentMethod === 'bank' || paymentMethod === 'bank_transfer' ? cashSettledMinor : 0,
                  wallet_in_minor: paymentMethod === 'wallet' ? cashSettledMinor : 0,
                  credit_issued_minor: paymentMethod === 'credit' ? cashSettledMinor : 0,
                }
              : undefined,
          tx_count_delta: 1,
        });
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    router.post('/api/v2/commerce/orders/:id/fulfill', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const order = await env.DB.prepare(
        'SELECT * FROM commerce_orders WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<CommerceOrderRecord>();
      if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Commerce order not found.');
      const orderBranchId = resolveBranchId(ctx, order.branch_id);
      if (body.branch_id !== undefined && resolveBranchId(ctx, body.branch_id) !== orderBranchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Order belongs to another branch.');
      }

      const linesRes = await env.DB.prepare(
        'SELECT * FROM commerce_order_lines WHERE business_id = ? AND order_id = ? ORDER BY line_no ASC LIMIT 100'
      )
        .bind(businessId, order.id)
        .all<Record<string, unknown>>();
      const lines = linesRes.results || [];
      const mode = body.mode === 'COUNTER_HANDOVER' ? 'COUNTER_HANDOVER' : 'CREATE_PICK_LIST';
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let pickListId = order.pick_list_id || null;
      let fulfillmentStatus: CommerceOrderRecord['fulfillment_status'] = 'FULFILLED';

      if (mode === 'CREATE_PICK_LIST' && !pickListId) {
        pickListId = nextId('pick');
        const pickNo = makeDocNo('PK');
        const totalQty = lines.reduce((s, l) => s + Number(l.qty || 0), 0);
        fulfillmentStatus = 'PICKING';
        stmts.push(
          env.DB.prepare(
            `INSERT INTO pick_lists (
              id, business_id, branch_id, warehouse_id, pick_no, source_type, source_id,
              customer_id, customer_name, status, pick_date, notes, total_requested_qty,
              total_picked_qty, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'SALES_ORDER', ?, ?, ?, 'IN_PROGRESS', ?, ?, ?, 0, ?, ?, ?, ?)`
          ).bind(
            pickListId,
            businessId,
            order.branch_id,
            order.warehouse_id,
            pickNo,
            order.id,
            order.customer_id,
            order.customer_name,
            todayIsoDate(),
            `Fulfillment pick list for ${order.order_no}`,
            totalQty,
            actorUid,
            `${idempotencyKey}:pick`,
            nowIso,
            nowIso
          )
        );
        for (let i = 0; i < lines.length; i += 1) {
          const ln = lines[i];
          stmts.push(
            env.DB.prepare(
              `INSERT INTO pick_list_lines (
                id, pick_list_id, business_id, line_no, sku_id, sku_code, sku_name,
                unit, requested_qty, picked_qty, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unit', ?, 0, ?)`
            ).bind(
              nextId('pkl'),
              pickListId,
              businessId,
              i + 1,
              String(ln.sku_id),
              String(ln.sku_id),
              String(ln.sku_name || ln.sku_id),
              Number(ln.qty || 1),
              nowIso
            )
          );
        }
      }

      const result = {
        ok: true,
        order_id: order.id,
        fulfillment_status: fulfillmentStatus,
        pick_list_id: pickListId,
      };
      stmts.push(
        env.DB.prepare(
          `UPDATE commerce_orders
           SET fulfillment_status = ?, pick_list_id = COALESCE(?, pick_list_id), updated_at = ?
           WHERE business_id = ? AND id = ? AND branch_id = ?`
        ).bind(fulfillmentStatus, pickListId, nowIso, businessId, order.id, order.branch_id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_orders', order.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 8. Returns & Exchanges with Reason Codes
    router.get('/api/v2/commerce/return-reasons', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), { allowStar: true });
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const res = await env.DB.prepare(
        `SELECT * FROM commerce_return_reason_codes
         WHERE business_id = ?
         ORDER BY reason_code ASC, effective_from DESC
         LIMIT 60`
      )
        .bind(businessId)
        .all<ReturnReasonCodeRecord>();
      return jsonResponse({ ok: true, business_id: businessId, reason_codes: res.results || [] });
    });

    router.post('/api/v2/commerce/return-reasons', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      requirePermission(ctx, 'branches.manage', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const reasonCode = String(body.reason_code || '').trim().toUpperCase().slice(0, 40);
      const label = cleanText(body.label, 120);
      if (!reasonCode || !label) {
        throw new GuardError(400, 'INVALID_REASON', 'reason_code and label are required.');
      }
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, effectiveFrom) : null;
      const id = cleanText(body.id, 64) || nextId('rrc');
      const nowIso = new Date().toISOString();

      const rec: ReturnReasonCodeRecord = {
        id,
        business_id: businessId,
        reason_code: reasonCode,
        label,
        restock_allowed: body.restock_allowed === false || body.restock_allowed === 0 ? 0 : 1,
        requires_inspection: body.requires_inspection === true || body.requires_inspection === 1 ? 1 : 0,
        shrinkage_account_code: cleanText(body.shrinkage_account_code, 16) || '5105',
        kra_rfd_rsn_cd: cleanText(body.kra_rfd_rsn_cd, 8) || '01',
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 200),
      };
      const result = { ok: true, reason: rec };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_return_reason_codes (
            id, business_id, reason_code, label, restock_allowed, requires_inspection,
            shrinkage_account_code, kra_rfd_rsn_cd, effective_from, effective_to,
            verification_status, active, notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, reason_code, effective_from) DO UPDATE SET
            label = excluded.label,
            restock_allowed = excluded.restock_allowed,
            requires_inspection = excluded.requires_inspection,
            shrinkage_account_code = excluded.shrinkage_account_code,
            kra_rfd_rsn_cd = excluded.kra_rfd_rsn_cd,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          rec.id,
          businessId,
          rec.reason_code,
          rec.label,
          rec.restock_allowed,
          rec.requires_inspection,
          rec.shrinkage_account_code,
          rec.kra_rfd_rsn_cd,
          rec.effective_from,
          rec.effective_to,
          rec.verification_status,
          rec.active,
          rec.notes,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_return_reason_codes', rec.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    router.get('/api/v2/commerce/returns', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const res =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT * FROM commerce_returns_exchanges
               WHERE business_id = ?
               ORDER BY return_date DESC, created_at DESC
               LIMIT 80`
            )
              .bind(businessId)
              .all<CommerceReturnExchangeRecord>()
          : await env.DB.prepare(
              `SELECT * FROM commerce_returns_exchanges
               WHERE business_id = ? AND branch_id = ?
               ORDER BY return_date DESC, created_at DESC
               LIMIT 80`
            )
              .bind(businessId, branchScope)
              .all<CommerceReturnExchangeRecord>();
      return jsonResponse({ ok: true, business_id: businessId, returns: res.results || [] });
    });

    router.post('/api/v2/commerce/returns', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.void', branchId);
      const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const rawReturnLines = Array.isArray(body.return_lines) ? body.return_lines : [];
      const rawExchangeLines = Array.isArray(body.exchange_lines) ? body.exchange_lines : [];
      if (rawReturnLines.length === 0) {
        throw new GuardError(400, 'INVALID_RETURN', 'At least one return_lines entry is required.');
      }

      const originalOrderId = cleanText(body.original_order_id, 64);
      const customerId = cleanText(body.customer_id, 64);
      if (originalOrderId) {
        const origOrder = await env.DB.prepare(
          'SELECT id, branch_id FROM commerce_orders WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, originalOrderId)
          .first<{ id: string; branch_id: string }>();
        if (!origOrder) {
          throw new GuardError(404, 'ORDER_NOT_FOUND', 'Original commerce order not found.');
        }
        if (origOrder.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Original order belongs to another branch.');
        }
      }
      if (customerId) {
        const cust = await env.DB.prepare(
          'SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<{ id: string }>();
        if (!cust) {
          throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'AR customer not found.');
        }
      }

      const returnKind = rawExchangeLines.length > 0 || body.return_kind === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN';
      const returnDate = cleanIsoDate(body.return_date, todayIsoDate());
      const reasonCode = String(body.reason_code || '').trim().toUpperCase();
      const refundMethod = (cleanText(body.refund_method, 24) || 'cash').toLowerCase();
      const actorUid = effectiveActorUid(ctx);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const nowIso = new Date().toISOString();

      await ensureCommerceCoaAccounts(env.DB, businessId);
      const reasonsRes = await env.DB.prepare(
        'SELECT * FROM commerce_return_reason_codes WHERE business_id = ? AND active = 1 LIMIT 50'
      )
        .bind(businessId)
        .all<ReturnReasonCodeRecord>();
      const reasonRow = resolveEffectiveReturnReason(reasonsRes.results || [], {
        business_id: businessId,
        reason_code: reasonCode,
        as_of_date: returnDate,
      });
      if (!reasonRow) {
        throw new GuardError(400, 'UNKNOWN_REASON_CODE', `Active return reason code '${reasonCode}' not found.`);
      }

      const allSkuIds = [
        ...rawReturnLines.map((l) => String((l as Record<string, unknown>).sku_id || '')),
        ...rawExchangeLines.map((l) => String((l as Record<string, unknown>).sku_id || '')),
      ].filter(Boolean);
      const skuMap = await loadActiveSkusMap(env.DB, businessId, allSkuIds);

      const returnId = nextId('cret');
      const returnNo = cleanText(body.return_no, 40) || makeDocNo(returnKind === 'EXCHANGE' ? 'EXC' : 'RET');
      const stmts: D1Statement[] = [];

      let returnSubTotal = 0;
      let returnTaxTotal = 0;
      let returnTotal = 0;
      let restockCostMinor = 0;
      let shrinkageCostMinor = 0;

      let exchangeSubTotal = 0;
      let exchangeTaxTotal = 0;
      let exchangeTotal = 0;
      let exchangeCogsMinor = 0;
      const analyticsLines: AnalyticsEventLineItem[] = [];
      const returnReceipts: Array<{
        skuId: string;
        qty: number;
        unitCostMinor: number;
        receiptId: string;
        sourceType: 'SALES_RETURN';
      }> = [];

      try {
        for (let i = 0; i < rawReturnLines.length; i += 1) {
          const r = rawReturnLines[i] as Record<string, unknown>;
          const skuId = cleanText(r.sku_id, 64);
          const qty = cleanNum(r.qty, 0);
          if (!skuId || qty <= 0) {
            throw new GuardError(400, 'INVALID_RETURN_LINE', 'Each return line requires sku_id and qty > 0.');
          }
          const sku = skuMap.get(skuId);
          if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${skuId}' not found.`);

          const unitPriceMinor =
            r.unit_price_minor !== undefined
              ? Math.max(0, cleanInt(r.unit_price_minor))
              : Math.max(0, cleanInt(sku.sell_price_minor, 0));
          const unitCostMinor =
            r.unit_cost_minor !== undefined
              ? Math.max(0, cleanInt(r.unit_cost_minor))
              : Math.max(0, cleanInt(sku.cost_price_minor, 0));
          const taxTyCd = (cleanText(r.tax_ty_cd, 4) || sku.tax_ty_cd || 'B') as KraTaxTypeCode;
          const taxCalc = computeLineTaxMinor({
            qty,
            unitPriceMinor,
            taxInclusive: r.tax_inclusive !== false,
            rateBps: taxTyCd === 'B' ? 1600 : taxTyCd === 'E' ? 800 : 0,
          });
          const lineCost = Math.round(unitCostMinor * qty);
          const shouldRestock =
            r.restock !== undefined
              ? Boolean(r.restock) && Number(reasonRow.restock_allowed) === 1
              : Number(reasonRow.restock_allowed) === 1;

          if (shouldRestock && lineCost >= 0) {
            returnReceipts.push({
              skuId,
              qty,
              unitCostMinor,
              receiptId: `${returnId}_ret_${i + 1}`,
              sourceType: 'SALES_RETURN',
            });
            restockCostMinor += lineCost;
          } else {
            shrinkageCostMinor += lineCost;
          }

          returnSubTotal += taxCalc.taxableMinor;
          returnTaxTotal += taxCalc.taxMinor;
          returnTotal += taxCalc.totalMinor;

          stmts.push(
            env.DB.prepare(
              `INSERT INTO commerce_return_lines (
                id, business_id, return_id, line_kind, line_no, sku_id, sku_name, category,
                qty, unit_price_minor, tax_minor, total_minor, unit_cost_minor, total_cost_minor, restocked
              ) VALUES (?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('crl'),
              businessId,
              returnId,
              i + 1,
              skuId,
              sku.name,
              sku.category,
              qty,
              unitPriceMinor,
              taxCalc.taxMinor,
              taxCalc.totalMinor,
              unitCostMinor,
              lineCost,
              shouldRestock ? 1 : 0
            )
          );
          analyticsLines.push({
            sku_id: skuId,
            sku_name: sku.name,
            category: sku.category,
            qty: 0,
            returned_qty: qty,
            restocked_qty: shouldRestock ? qty : 0,
            revenue_minor: -taxCalc.totalMinor,
            cogs_minor: shouldRestock ? -lineCost : 0,
            tax_minor: -taxCalc.taxMinor,
            gross_profit_minor: -(taxCalc.taxableMinor - (shouldRestock ? lineCost : 0)),
          });
        }

        if (returnReceipts.length > 0) {
          const received = await receiveSkuStockForOperationsBatch(env.DB, {
            businessId,
            branchId,
            warehouseId,
            receiptDate: returnDate,
            actorUid,
            nowIso,
            receipts: returnReceipts,
          });
          stmts.push(...received.persist_statements);
        }

        const validatedExchangeLines = rawExchangeLines.map((raw, i) => {
          const r = raw as Record<string, unknown>;
          const skuId = cleanText(r.sku_id, 64);
          const qty = cleanNum(r.qty, 0);
          if (!skuId || qty <= 0) {
            throw new GuardError(400, 'INVALID_EXCHANGE_LINE', 'Each exchange line requires sku_id and qty > 0.');
          }
          const sku = skuMap.get(skuId);
          if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', `SKU '${skuId}' not found.`);
          return { raw: r, skuId, qty, sku, lineNo: i + 1 };
        });

        const exchangeIssueBatch = await issueSkuStockForOperations(env.DB, {
          businessId,
          branchId,
          warehouseId,
          issueDate: returnDate,
          actorUid,
          nowIso,
          operations: validatedExchangeLines.map((line) => ({
            skuId: line.skuId,
            qty: line.qty,
            issueId: `${returnId}_ex_${line.lineNo}`,
          })),
        });
        stmts.push(...exchangeIssueBatch.persist_statements);

        for (let i = 0; i < validatedExchangeLines.length; i += 1) {
          const { raw: r, skuId, qty, sku } = validatedExchangeLines[i];
          const issueRes = exchangeIssueBatch.results[i];
          const unitPriceMinor =
            r.unit_price_minor !== undefined
              ? Math.max(0, cleanInt(r.unit_price_minor))
              : Math.max(0, cleanInt(sku.sell_price_minor, 0));
          const taxTyCd = (cleanText(r.tax_ty_cd, 4) || sku.tax_ty_cd || 'B') as KraTaxTypeCode;
          const taxCalc = computeLineTaxMinor({
            qty,
            unitPriceMinor,
            taxInclusive: r.tax_inclusive !== false,
            rateBps: taxTyCd === 'B' ? 1600 : taxTyCd === 'E' ? 800 : 0,
          });

          exchangeSubTotal += taxCalc.taxableMinor;
          exchangeTaxTotal += taxCalc.taxMinor;
          exchangeTotal += taxCalc.totalMinor;
          exchangeCogsMinor += issueRes.total_cost_minor;

          stmts.push(
            env.DB.prepare(
              `INSERT INTO commerce_return_lines (
                id, business_id, return_id, line_kind, line_no, sku_id, sku_name, category,
                qty, unit_price_minor, tax_minor, total_minor, unit_cost_minor, total_cost_minor, restocked
              ) VALUES (?, ?, ?, 'EXCHANGE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
            ).bind(
              nextId('crl'),
              businessId,
              returnId,
              i + 1,
              skuId,
              sku.name,
              sku.category,
              qty,
              unitPriceMinor,
              taxCalc.taxMinor,
              taxCalc.totalMinor,
              issueRes.unit_cost_minor,
              issueRes.total_cost_minor
            )
          );
          analyticsLines.push({
            sku_id: skuId,
            sku_name: sku.name,
            category: sku.category,
            qty,
            revenue_minor: taxCalc.totalMinor,
            cogs_minor: issueRes.total_cost_minor,
            tax_minor: taxCalc.taxMinor,
            gross_profit_minor: taxCalc.taxableMinor - issueRes.total_cost_minor,
          });
        }

        const journalInput = buildCommerceReturnExchangeJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          return_id: returnId,
          return_no: returnNo,
          return_kind: returnKind,
          return_date: returnDate,
          refund_method: refundMethod,
          reason_code: reasonRow.reason_code,
          shrinkage_account_code: reasonRow.shrinkage_account_code,
          return_subtotal_minor: returnSubTotal,
          return_tax_minor: returnTaxTotal,
          return_total_minor: returnTotal,
          restock_cost_minor: restockCostMinor,
          shrinkage_cost_minor: shrinkageCostMinor,
          exchange_subtotal_minor: exchangeSubTotal,
          exchange_tax_minor: exchangeTaxTotal,
          exchange_total_minor: exchangeTotal,
          exchange_cogs_minor: exchangeCogsMinor,
          actor_uid: actorUid,
        });

        const builtJournal = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          journalInput,
          `${idempotencyKey}:ret`
        );
        stmts.push(...builtJournal.statements);

        const netSettlementMinor = Math.abs(returnTotal - exchangeTotal);
        const settlementDirection =
          returnTotal > exchangeTotal
            ? 'REFUND_TO_CUSTOMER'
            : exchangeTotal > returnTotal
              ? 'CUSTOMER_TOPUP'
              : 'EVEN';

        const retRecord: CommerceReturnExchangeRecord = {
          id: returnId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          return_no: returnNo,
          return_kind: returnKind,
          return_date: returnDate,
          original_order_id: originalOrderId,
          customer_id: customerId,
          reason_code: reasonRow.reason_code,
          kra_rfd_rsn_cd: reasonRow.kra_rfd_rsn_cd,
          refund_method: refundMethod,
          return_subtotal_minor: returnSubTotal,
          return_tax_minor: returnTaxTotal,
          return_total_minor: returnTotal,
          restock_cost_minor: restockCostMinor,
          shrinkage_cost_minor: shrinkageCostMinor,
          exchange_total_minor: exchangeTotal,
          exchange_tax_minor: exchangeTaxTotal,
          exchange_cogs_minor: exchangeCogsMinor,
          net_settlement_minor: netSettlementMinor,
          settlement_direction: settlementDirection,
          journal_id: builtJournal.journal_id,
          created_at: nowIso,
        };
        const result = { ok: true, return_record: retRecord };

        stmts.push(
          env.DB.prepare(
            `INSERT INTO commerce_returns_exchanges (
              id, business_id, branch_id, warehouse_id, return_no, return_kind, return_date,
              original_order_id, customer_id, reason_code, kra_rfd_rsn_cd, refund_method,
              return_subtotal_minor, return_tax_minor, return_total_minor, restock_cost_minor,
              shrinkage_cost_minor, exchange_total_minor, exchange_tax_minor, exchange_cogs_minor,
              net_settlement_minor, settlement_direction, journal_id, notes, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            retRecord.id,
            businessId,
            branchId,
            warehouseId,
            retRecord.return_no,
            retRecord.return_kind,
            retRecord.return_date,
            retRecord.original_order_id,
            retRecord.customer_id,
            retRecord.reason_code,
            retRecord.kra_rfd_rsn_cd,
            retRecord.refund_method,
            retRecord.return_subtotal_minor,
            retRecord.return_tax_minor,
            retRecord.return_total_minor,
            retRecord.restock_cost_minor,
            retRecord.shrinkage_cost_minor,
            retRecord.exchange_total_minor,
            retRecord.exchange_tax_minor,
            retRecord.exchange_cogs_minor,
            retRecord.net_settlement_minor,
            retRecord.settlement_direction,
            retRecord.journal_id,
            cleanText(body.notes, 200),
            idempotencyKey,
            actorUid,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_returns_exchanges', returnId, result, nowIso)
        );

        await runBatches(env.DB, stmts);
        await enqueueAnalyticsAggregateJob(env.DB, {
          event_type: 'COMMERCE_RETURN_POSTED',
          event_id: returnId,
          business_id: businessId,
          branch_id: branchId,
          business_date: returnDate,
          lines: analyticsLines,
          cash:
            netSettlementMinor > 0
              ? settlementDirection === 'REFUND_TO_CUSTOMER'
                ? {
                    cash_out_minor: refundMethod === 'cash' ? netSettlementMinor : 0,
                    mpesa_out_minor: refundMethod === 'mpesa' ? netSettlementMinor : 0,
                    bank_out_minor:
                      refundMethod === 'bank' || refundMethod === 'bank_transfer' ? netSettlementMinor : 0,
                  }
                : settlementDirection === 'CUSTOMER_TOPUP'
                  ? {
                      cash_in_minor: refundMethod === 'cash' ? netSettlementMinor : 0,
                      mpesa_in_minor: refundMethod === 'mpesa' ? netSettlementMinor : 0,
                      bank_in_minor:
                        refundMethod === 'bank' || refundMethod === 'bank_transfer' ? netSettlementMinor : 0,
                    }
                  : undefined
              : undefined,
          tx_count_delta: 1,
        });
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 9. Bounded Analytics Reports: Gross Margin, Category Profitability & Basket Analysis
    async function loadBoundedSkuSalesRows(
      db: Env['DB'],
      businessId: string,
      branchScope: string
    ): Promise<SkuSalesAggInput[]> {
      const isConsolidated = branchScope === '__consolidated__';
      const [salesRes, returnsRes, commRes] = await Promise.all([
        isConsolidated
          ? db
              .prepare(
                `SELECT ol.sku_id, ol.sku_name, ol.category,
                        SUM(ol.qty) AS units_sold,
                        SUM(ROUND(ol.base_unit_price_minor * ol.qty)) AS gross_revenue_minor,
                        SUM(ol.tier_discount_minor + ol.promo_discount_minor) AS discounts_minor,
                        SUM(ol.tax_minor) AS tax_minor,
                        SUM(ol.cogs_minor) AS cogs_minor
                 FROM commerce_order_lines ol
                 INNER JOIN commerce_orders o
                   ON o.business_id = ol.business_id AND o.id = ol.order_id
                 WHERE ol.business_id = ? AND o.status != 'CANCELLED'
                 GROUP BY ol.sku_id, ol.sku_name, ol.category
                 LIMIT 200`
              )
              .bind(businessId)
              .all<{
                sku_id: string;
                sku_name: string;
                category: string;
                units_sold: number;
                gross_revenue_minor: number;
                discounts_minor: number;
                tax_minor: number;
                cogs_minor: number;
              }>()
          : db
              .prepare(
                `SELECT ol.sku_id, ol.sku_name, ol.category,
                        SUM(ol.qty) AS units_sold,
                        SUM(ROUND(ol.base_unit_price_minor * ol.qty)) AS gross_revenue_minor,
                        SUM(ol.tier_discount_minor + ol.promo_discount_minor) AS discounts_minor,
                        SUM(ol.tax_minor) AS tax_minor,
                        SUM(ol.cogs_minor) AS cogs_minor
                 FROM commerce_order_lines ol
                 INNER JOIN commerce_orders o
                   ON o.business_id = ol.business_id AND o.id = ol.order_id
                 WHERE ol.business_id = ? AND o.status != 'CANCELLED' AND o.branch_id = ?
                 GROUP BY ol.sku_id, ol.sku_name, ol.category
                 LIMIT 200`
              )
              .bind(businessId, branchScope)
              .all<{
                sku_id: string;
                sku_name: string;
                category: string;
                units_sold: number;
                gross_revenue_minor: number;
                discounts_minor: number;
                tax_minor: number;
                cogs_minor: number;
              }>(),
        isConsolidated
          ? db
              .prepare(
                `SELECT rl.sku_id, rl.sku_name, rl.category,
                        SUM(rl.total_minor - rl.tax_minor) AS returns_minor,
                        SUM(CASE WHEN rl.restocked = 1 THEN rl.total_cost_minor ELSE 0 END) AS return_cogs_minor
                 FROM commerce_return_lines rl
                 INNER JOIN commerce_returns_exchanges r
                   ON r.business_id = rl.business_id AND r.id = rl.return_id
                 WHERE rl.business_id = ? AND rl.line_kind = 'RETURN'
                 GROUP BY rl.sku_id, rl.sku_name, rl.category
                 LIMIT 200`
              )
              .bind(businessId)
              .all<{
                sku_id: string;
                sku_name: string;
                category: string;
                returns_minor: number;
                return_cogs_minor: number;
              }>()
          : db
              .prepare(
                `SELECT rl.sku_id, rl.sku_name, rl.category,
                        SUM(rl.total_minor - rl.tax_minor) AS returns_minor,
                        SUM(CASE WHEN rl.restocked = 1 THEN rl.total_cost_minor ELSE 0 END) AS return_cogs_minor
                 FROM commerce_return_lines rl
                 INNER JOIN commerce_returns_exchanges r
                   ON r.business_id = rl.business_id AND r.id = rl.return_id
                 WHERE rl.business_id = ? AND rl.line_kind = 'RETURN' AND r.branch_id = ?
                 GROUP BY rl.sku_id, rl.sku_name, rl.category
                 LIMIT 200`
              )
              .bind(businessId, branchScope)
              .all<{
                sku_id: string;
                sku_name: string;
                category: string;
                returns_minor: number;
                return_cogs_minor: number;
              }>(),
        isConsolidated
          ? db
              .prepare(
                `SELECT COALESCE(SUM(commission_minor), 0) AS total_comm
                 FROM commerce_commission_entries
                 WHERE business_id = ? AND status != 'REVERSED'`
              )
              .bind(businessId)
              .first<{ total_comm: number }>()
              .catch(() => ({ total_comm: 0 }))
          : db
              .prepare(
                `SELECT COALESCE(SUM(commission_minor), 0) AS total_comm
                 FROM commerce_commission_entries
                 WHERE business_id = ? AND status != 'REVERSED' AND branch_id = ?`
              )
              .bind(businessId, branchScope)
              .first<{ total_comm: number }>()
              .catch(() => ({ total_comm: 0 })),
      ]);

      const retBySku = new Map((returnsRes.results || []).map((r) => [r.sku_id, r]));
      const totalGross = (salesRes.results || []).reduce(
        (s, r) => s + Math.max(0, Number(r.gross_revenue_minor || 0)),
        0
      );
      const totalComm = Math.max(0, Number(commRes?.total_comm || 0));

      return (salesRes.results || []).map((s) => {
        const ret = retBySku.get(s.sku_id);
        const allocComm =
          totalGross > 0
            ? Math.round((totalComm * Math.max(0, Number(s.gross_revenue_minor || 0))) / totalGross)
            : 0;
        return {
          sku_id: s.sku_id,
          sku_name: s.sku_name,
          category: s.category,
          units_sold: Number(s.units_sold || 0),
          gross_revenue_minor: asIntMinor(s.gross_revenue_minor),
          discounts_minor: asIntMinor(s.discounts_minor),
          returns_minor: asIntMinor(ret?.returns_minor || 0),
          tax_minor: asIntMinor(s.tax_minor),
          cogs_minor: asIntMinor(s.cogs_minor),
          return_cogs_minor: asIntMinor(ret?.return_cogs_minor || 0),
          commissions_minor: allocComm,
        };
      });
    }

    router.get('/api/v2/commerce/reports/gross-margin', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const skuInputs = await loadBoundedSkuSalesRows(env.DB, businessId, branchScope);
      const report = computeGrossMarginReport(skuInputs);
      return jsonResponse({ ok: true, business_id: businessId, ...report });
    });

    router.get('/api/v2/commerce/reports/category-profitability', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const skuInputs = await loadBoundedSkuSalesRows(env.DB, businessId, branchScope);
      const categories = computeCategoryProfitabilityReport(skuInputs);
      return jsonResponse({ ok: true, business_id: businessId, categories });
    });

    router.get('/api/v2/commerce/reports/basket-analysis', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const topN = Math.min(30, Math.max(5, cleanInt(url.searchParams.get('top_n'), 15)));
      const linesRes =
        branchScope === '__consolidated__'
          ? await env.DB.prepare(
              `SELECT ol.order_id, o.total_minor AS order_total_minor, ol.sku_id, ol.sku_name, ol.qty
               FROM commerce_order_lines ol
               INNER JOIN commerce_orders o
                 ON o.business_id = ol.business_id AND o.id = ol.order_id
               WHERE ol.business_id = ? AND o.status != 'CANCELLED'
               ORDER BY o.order_date DESC, o.created_at DESC
               LIMIT 600`
            )
              .bind(businessId)
              .all<BasketOrderLineInput>()
          : await env.DB.prepare(
              `SELECT ol.order_id, o.total_minor AS order_total_minor, ol.sku_id, ol.sku_name, ol.qty
               FROM commerce_order_lines ol
               INNER JOIN commerce_orders o
                 ON o.business_id = ol.business_id AND o.id = ol.order_id
               WHERE ol.business_id = ? AND o.status != 'CANCELLED' AND o.branch_id = ?
               ORDER BY o.order_date DESC, o.created_at DESC
               LIMIT 600`
            )
              .bind(businessId, branchScope)
              .all<BasketOrderLineInput>();

      const report = computeBasketAnalysisReport(linesRes.results || [], topN);
      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    registerCommerceVanAndRepRoutes(router);
  },
};
