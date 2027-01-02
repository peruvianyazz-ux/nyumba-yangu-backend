import {
  computeAdAnalyticsSummary,
  computeCampaignAnalyticsRow,
  resolveAdPaymentAccountCode,
  selectSponsoredPlacementSlots,
  buildAdWalletRefundJournalData,
} from '../../../src/shared/adMarketplace/engine.ts';
import { canEditCreative, changedGuardedFields, isPublishedStatus, publishStamp, versionSnapshot } from './editRules.ts';
import type {
  AdCampaignRecord,
  AdCampaignStatus,
  AdDailyMetricRecord,
  AdPaidEventPromoRecord,
  AdPlacementSlot,
  AdPricingRuleKey,
  AdPricingRuleRecord,
  AdWalletTransactionRecord,
} from '../../../src/shared/adMarketplace/types.ts';
import {
  extractCallbackTokenFromRequestUrl,
  omitCallbackTokenHash,
  parseStkCallbackPayload,
} from '../../../src/shared/darajaCrypto.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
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
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';
import { isSafeAdPosterUrl, isSafeAdVideoUrl } from '../../../src/shared/adMarketplace/media.ts';
import {
  assertEventNotForeign,
  buildInsertCampaignStmt,
  confirmAdWalletTopupTx,
  confirmPaidEventPromoStk,
  createPaidEventPromoOrder,
  ensureAdMarketplaceCoa,
  getCampaignScoped,
  getOrCreateAdWallet,
  initiateAdWalletTopupStk,
  loadEffectiveAdConfig,
  normalizeCampaignType,
  normalizePlacementSlot,
  normalizePricingModel,
  postAdJournalSafe,
  recordAdConversion,
  recordAdTelemetry,
} from './service.ts';

const VALID_RULE_UNITS: Record<AdPricingRuleKey, AdPricingRuleRecord['unit']> = {
  MIN_CPC_MINOR: 'minor',
  MIN_CPM_MINOR: 'minor',
  MIN_CPA_MINOR: 'minor',
  MIN_WALLET_TOPUP_MINOR: 'minor',
  EVENT_BOOST_FEE_MINOR: 'minor',
  EVENT_BOOST_DURATION_DAYS: 'days',
  AD_TAX_APPLICABLE_FLAG: 'flag',
  BOT_IMPRESSION_COOLDOWN_SEC: 'seconds',
  BOT_CLICK_COOLDOWN_SEC: 'seconds',
  BOT_HOURLY_VIEWER_BURST_CAP: 'count',
  ATTRIBUTION_WINDOW_DAYS: 'days',
};

const VALID_CAMPAIGN_STATUSES = new Set<AdCampaignStatus>([
  'DRAFT',
  'SCHEDULED',
  'ACTIVE',
  'PAUSED',
  'BUDGET_EXHAUSTED',
  'ENDED',
  'ARCHIVED',
]);

function extractClientIp(request: Request): string | null {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() || null;
  return null;
}

export const adMarketplaceModule: WorkerModule = {
  name: 'ad_marketplace',
  register(router) {
    // 1. Effective-dated Ad Marketplace Rules
    router.get('/api/v2/ads/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOf = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const { rules, config } = await loadEffectiveAdConfig(env.DB, businessId, branchId, asOf);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOf,
        config,
        rules,
      });
    });

    router.post('/api/v2/ads/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const ruleKey = String(body.rule_key || '').trim() as AdPricingRuleKey;
      if (!(ruleKey in VALID_RULE_UNITS)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported advertising pricing rule_key.');
      }

      const valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('adrul');

      const rule: AdPricingRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        unit: VALID_RULE_UNITS[ruleKey],
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active: body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, rule };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO ad_pricing_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, notes,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          rule.id,
          rule.business_id,
          rule.branch_id,
          rule.rule_key,
          rule.value_int,
          rule.unit,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          rule.active,
          rule.notes,
          rule.created_by,
          rule.created_at,
          rule.updated_at
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_pricing_rules',
          rule.id,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 201);
    });

    // 2. Ad Wallet Balance & M-Pesa STK Funding
    router.get('/api/v2/ads/wallet', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const wallet = await getOrCreateAdWallet(env.DB, businessId, branchId);
      const txRes = await env.DB.prepare(
        `SELECT * FROM ad_wallet_transactions
         WHERE business_id = ? AND branch_id = ?
         ORDER BY created_at DESC LIMIT 50`
      )
        .bind(businessId, branchId)
        .all<AdWalletTransactionRecord>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        wallet,
        transactions: (txRes.results || []).map(omitCallbackTokenHash),
      });
    });

    router.post('/api/v2/ads/wallet/topup', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const amountMinor = Math.round(Number(body.amount_minor ?? 0));
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be positive integer minor units.');
      }

      const res = await initiateAdWalletTopupStk({
        env,
        requestUrl: request.url,
        businessId,
        branchId,
        legalEntityId,
        phone: String(body.phone || ''),
        amountMinor,
        channel: body.channel === 'bank' ? 'bank' : 'mpesa',
        mpesaReceiptOverride: ctx.is_platform_admin ? cleanText(body.mpesa_receipt, 64) : null,
        actorUid: effectiveActorUid(ctx),
        idempotencyKey: idemKey,
      });

      const payload = { ok: true, ...res };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_wallet_transactions',
          res.transaction.id,
          payload,
          res.transaction.created_at
        ),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/ads/wallet/topup/:id/confirm', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);

      const res = await confirmAdWalletTopupTx({
        env,
        businessId,
        txId: params.id,
        mpesaReceipt: ctx.is_platform_admin ? cleanText(body.mpesa_receipt, 64) : null,
        resultCode:
          ctx.is_platform_admin && body.result_code !== undefined && body.result_code !== null
            ? Number(body.result_code)
            : undefined,
        resultDesc: ctx.is_platform_admin ? cleanText(body.result_desc, 200) : null,
        actorUid: effectiveActorUid(ctx),
        legalEntityId,
        queryDarajaIfPending: true,
        requireDarajaQuery: !ctx.is_platform_admin,
      });

      return jsonResponse({ ok: true, ...res });
    });

    router.post('/api/v2/ads/wallet/refund', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const nowIso = new Date().toISOString();
      const wallet = await getOrCreateAdWallet(env.DB, businessId, branchId, nowIso);
      const amountMinor = Math.round(Number(body.amount_minor ?? 0));
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Refund amount_minor must be positive.');
      }
      if (amountMinor > wallet.balance_minor) {
        throw new GuardError(
          400,
          'INSUFFICIENT_AD_WALLET',
          'Refund amount exceeds current prepaid ad wallet balance.'
        );
      }

      const channel = body.channel === 'bank' ? 'bank' : 'mpesa';
      const reason = cleanText(body.reason, 180) || 'Campaign wallet balance withdrawal';
      const txId = nextId('adtx');
      const jId = nextId('jrn');
      const newBal = wallet.balance_minor - amountMinor;
      const coa = await ensureAdMarketplaceCoa(env.DB, businessId, nowIso);
      const payAcct = resolveAdPaymentAccountCode(channel, coa);
      const jData = buildAdWalletRefundJournalData({
        journalId: jId,
        businessId,
        branchId,
        legalEntityId,
        txId,
        amountMinor,
        reason,
        channel,
        coa,
        entryDate: nowIso.slice(0, 10),
        createdBy: effectiveActorUid(ctx),
        createdAt: nowIso,
      });

      const txRecord: AdWalletTransactionRecord = {
        id: txId,
        business_id: businessId,
        branch_id: branchId,
        wallet_id: wallet.id,
        tx_type: 'REFUND',
        status: 'COMPLETED',
        amount_minor: amountMinor,
        tax_minor: 0,
        balance_after_minor: newBal,
        campaign_id: null,
        journal_id: jId,
        reference: cleanText(body.reference, 64) || txId,
        notes: `${reason} (Dr ${payAcct})`,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE ad_wallets
           SET balance_minor = balance_minor - ?,
               total_refunded_minor = total_refunded_minor + ?,
               updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(amountMinor, amountMinor, nowIso, wallet.id, businessId),
        env.DB.prepare(
          `INSERT INTO ad_wallet_transactions (
            id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
            balance_after_minor, journal_id, reference, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'REFUND', 'COMPLETED', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          txRecord.id,
          businessId,
          branchId,
          wallet.id,
          amountMinor,
          newBal,
          jId,
          txRecord.reference,
          txRecord.notes,
          idemKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
      ];

      const postedJournalId = jData
        ? await postAdJournalSafe(env.DB, {
            businessId,
            postingInput: jData.postingInput,
            idempotencyKey: `ad_refund_${idemKey}`,
            extraStatements: stmts,
            nowIso,
          })
        : (await runBatches(env.DB, stmts), null);

      const updatedWallet = await getOrCreateAdWallet(env.DB, businessId, branchId, nowIso);
      const payload = {
        ok: true,
        wallet: updatedWallet,
        transaction: { ...txRecord, journal_id: postedJournalId },
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_wallet_transactions',
          txRecord.id,
          payload,
          nowIso
        ),
      ]);
      return jsonResponse(payload, 200);
    });

    // 3. Campaign Management (all 8 campaign types, CPC/CPM/CPA, scheduling, budgets, geo)
    router.get('/api/v2/ads/campaigns', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rawBranch = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = rawBranch ? resolveBranchId(ctx, rawBranch) : null;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const statusFilter = cleanText(url.searchParams.get('status'), 32);
      const typeFilter = cleanText(url.searchParams.get('campaign_type'), 32);

      const conditions = ['business_id = ?'];
      const binds: unknown[] = [businessId];
      if (branchFilter) {
        conditions.push('branch_id = ?');
        binds.push(branchFilter);
      }
      if (statusFilter) {
        conditions.push('status = ?');
        binds.push(statusFilter);
      }
      if (typeFilter) {
        conditions.push('campaign_type = ?');
        binds.push(typeFilter);
      }

      const res = await env.DB.prepare(
        `SELECT * FROM ad_campaigns
         WHERE ${conditions.join(' AND ')}
         ORDER BY updated_at DESC LIMIT 100`
      )
        .bind(...binds)
        .all<AdCampaignRecord>();

      const campaigns = res.results || [];
      return jsonResponse({
        ok: true,
        business_id: businessId,
        campaigns,
        analytics_rows: campaigns.map(computeCampaignAnalyticsRow),
      });
    });

    router.post('/api/v2/ads/campaigns', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const campaignType = normalizeCampaignType(body.campaign_type);
      const pricingModel = normalizePricingModel(body.pricing_model);
      const placementSlot = normalizePlacementSlot(body.placement_slot, campaignType);

      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);
      const { config } = await loadEffectiveAdConfig(env.DB, businessId, branchId, today);

      const bidMinor = Math.max(0, Math.round(Number(body.bid_minor ?? 0)));
      const minFloor =
        pricingModel === 'CPC'
          ? config.min_cpc_minor
          : pricingModel === 'CPM'
            ? config.min_cpm_minor
            : config.min_cpa_minor;

      if (bidMinor < minFloor) {
        throw new GuardError(
          400,
          'BID_BELOW_FLOOR',
          `Minimum ${pricingModel} bid is KES ${(minFloor / 100).toFixed(2)} (${minFloor} minor units).`
        );
      }

      const totalBudgetMinor = Math.max(0, Math.round(Number(body.total_budget_minor ?? 0)));
      const dailyBudgetMinor = Math.max(0, Math.round(Number(body.daily_budget_minor ?? totalBudgetMinor)));
      if (totalBudgetMinor <= 0) {
        throw new GuardError(400, 'INVALID_BUDGET', 'total_budget_minor must be greater than zero.');
      }

      const name = cleanText(body.name, 140);
      const creativeTitle = cleanText(body.creative_title, 140) || name;
      if (!name || !creativeTitle) {
        throw new GuardError(400, 'NAME_REQUIRED', 'Campaign name and creative_title are required.');
      }

      const scheduledStartAt = cleanText(body.scheduled_start_at, 40) || nowIso;
      const scheduledEndAt = cleanText(body.scheduled_end_at, 40);
      let requestedStatus = String(body.status || 'ACTIVE').trim().toUpperCase() as AdCampaignStatus;
      if (!VALID_CAMPAIGN_STATUSES.has(requestedStatus)) {
        requestedStatus = 'DRAFT';
      }
      if (requestedStatus === 'ACTIVE' && Date.parse(scheduledStartAt) > Date.now() + 30_000) {
        requestedStatus = 'SCHEDULED';
      }

      const originalPriceMinor =
        body.original_price_minor !== undefined && body.original_price_minor !== null
          ? Math.max(0, Math.round(Number(body.original_price_minor)))
          : null;
      const promoPriceMinor =
        body.promo_price_minor !== undefined && body.promo_price_minor !== null
          ? Math.max(0, Math.round(Number(body.promo_price_minor)))
          : null;

      const creativeMediaType = body.creative_media_type === 'video' ? 'video' : 'image';
      const creativeVideoUrl = cleanText(body.creative_video_url, 500);
      const creativeImageUrl = cleanText(body.creative_image_url, 500);
      if (creativeMediaType === 'video' && (!isSafeAdVideoUrl(creativeVideoUrl) || !isSafeAdPosterUrl(creativeImageUrl))) {
        throw new GuardError(400, 'INVALID_VIDEO_CREATIVE', 'Video ads require an HTTPS MP4 or WebM URL and an HTTPS poster image URL.');
      }
      await assertEventNotForeign(env.DB, businessId, cleanText(body.target_event_id, 64));

      const campaign: AdCampaignRecord = {
        id: nextId('adcmp'),
        business_id: businessId,
        branch_id: branchId,
        name,
        campaign_type: campaignType,
        placement_slot: placementSlot,
        pricing_model: pricingModel,
        bid_minor: bidMinor,
        daily_budget_minor: dailyBudgetMinor,
        total_budget_minor: totalBudgetMinor,
        spent_minor: 0,
        today_spent_minor: 0,
        today_spend_date: today,
        cpm_micro_units: 0,
        scheduled_start_at: scheduledStartAt,
        scheduled_end_at: scheduledEndAt,
        status: requestedStatus,
        target_county: cleanText(body.target_county, 64),
        target_town: cleanText(body.target_town, 80),
        radius_km:
          body.radius_km !== undefined && body.radius_km !== null
            ? Math.max(1, Number(body.radius_km))
            : null,
        target_lat:
          body.target_lat !== undefined && body.target_lat !== null
            ? Number(body.target_lat)
            : null,
        target_lng:
          body.target_lng !== undefined && body.target_lng !== null
            ? Number(body.target_lng)
            : null,
        target_vertical: cleanText(body.target_vertical, 64),
        target_sku_id: cleanText(body.target_sku_id, 64),
        target_service_id: cleanText(body.target_service_id, 64),
        target_event_id: cleanText(body.target_event_id, 64),
        store_slug: cleanText(body.store_slug, 96),
        shop_name: cleanText(body.shop_name, 120),
        promo_code: cleanText(body.promo_code, 40)?.toUpperCase() || null,
        discount_pct: Math.max(0, Math.min(95, Math.round(Number(body.discount_pct ?? 0)))),
        original_price_minor: originalPriceMinor,
        promo_price_minor: promoPriceMinor,
        promo_badge:
          cleanText(body.promo_badge, 48) ||
          (campaignType === 'featured_event'
            ? 'Promoted Event'
            : campaignType === 'featured_store' || campaignType === 'vendor_profile'
              ? 'Featured Store'
              : 'Sponsored'),
        creative_title: creativeTitle,
        creative_description: cleanText(body.creative_description, 320),
        creative_image_url: creativeImageUrl,
        creative_media_type: creativeMediaType,
        creative_video_url: creativeMediaType === 'video' ? creativeVideoUrl : null,
        cta_label: cleanText(body.cta_label, 48) || 'View Offer',
        cta_url: cleanText(body.cta_url, 320),
        priority_score: Math.max(1, Math.min(1000, Math.round(Number(body.priority_score ?? 100)))),
        impressions_count: 0,
        valid_clicks_count: 0,
        bot_filtered_count: 0,
        conversions_count: 0,
        attributed_revenue_minor: 0,
        last_served_at: null,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, campaign };
      await runBatches(env.DB, [
        buildInsertCampaignStmt(env.DB, campaign, idemKey),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_campaigns',
          campaign.id,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 201);
    });

    router.patch('/api/v2/ads/campaigns/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const existing = await getCampaignScoped(env.DB, businessId, params.id);
      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);
      const { config } = await loadEffectiveAdConfig(
        env.DB,
        businessId,
        existing.branch_id,
        today
      );

      const nextPricingModel =
        body.pricing_model !== undefined
          ? normalizePricingModel(body.pricing_model)
          : existing.pricing_model;
      const nextBidMinor =
        body.bid_minor !== undefined
          ? Math.max(0, Math.round(Number(body.bid_minor)))
          : existing.bid_minor;

      if (existing.campaign_type !== 'featured_event' || existing.bid_minor > 0) {
        const minFloor =
          nextPricingModel === 'CPC'
            ? config.min_cpc_minor
            : nextPricingModel === 'CPM'
              ? config.min_cpm_minor
              : config.min_cpa_minor;
        if (nextBidMinor < minFloor) {
          throw new GuardError(
            400,
            'BID_BELOW_FLOOR',
            `Minimum ${nextPricingModel} bid is KES ${(minFloor / 100).toFixed(2)}.`
          );
        }
      }

      const nextName = body.name !== undefined ? cleanText(body.name, 140) || existing.name : existing.name;
      const nextSlot =
        body.placement_slot !== undefined
          ? normalizePlacementSlot(body.placement_slot, existing.campaign_type)
          : existing.placement_slot;
      const nextDaily =
        body.daily_budget_minor !== undefined
          ? Math.max(0, Math.round(Number(body.daily_budget_minor)))
          : existing.daily_budget_minor;
      const nextTotal =
        body.total_budget_minor !== undefined
          ? Math.max(1, Math.round(Number(body.total_budget_minor)))
          : existing.total_budget_minor;
      const nextStart =
        body.scheduled_start_at !== undefined
          ? cleanText(body.scheduled_start_at, 40) || existing.scheduled_start_at
          : existing.scheduled_start_at;
      const nextEnd =
        body.scheduled_end_at !== undefined
          ? cleanText(body.scheduled_end_at, 40)
          : existing.scheduled_end_at;
      const nextTitle =
        body.creative_title !== undefined
          ? cleanText(body.creative_title, 140) || existing.creative_title
          : existing.creative_title;
      const nextDesc =
        body.creative_description !== undefined
          ? cleanText(body.creative_description, 320)
          : existing.creative_description;
      const nextImg =
        body.creative_image_url !== undefined
          ? cleanText(body.creative_image_url, 500)
          : existing.creative_image_url;
      const nextMediaType = body.creative_media_type !== undefined
        ? (body.creative_media_type === 'video' ? 'video' : 'image')
        : (existing.creative_media_type || 'image');
      const nextVideoUrl = body.creative_video_url !== undefined
        ? cleanText(body.creative_video_url, 500)
        : existing.creative_video_url;
      if (nextMediaType === 'video' && (!isSafeAdVideoUrl(nextVideoUrl) || !isSafeAdPosterUrl(nextImg))) {
        throw new GuardError(400, 'INVALID_VIDEO_CREATIVE', 'Video ads require an HTTPS MP4 or WebM URL and an HTTPS poster image URL.');
      }
      const nextCounty =
        body.target_county !== undefined
          ? cleanText(body.target_county, 64)
          : existing.target_county;
      const nextTown =
        body.target_town !== undefined ? cleanText(body.target_town, 80) : existing.target_town;
      const nextRadius =
        body.radius_km !== undefined
          ? body.radius_km === null
            ? null
            : Math.max(1, Number(body.radius_km))
          : existing.radius_km;
      const nextVertical =
        body.target_vertical !== undefined
          ? cleanText(body.target_vertical, 64)
          : existing.target_vertical;
      const nextPromoCode =
        body.promo_code !== undefined
          ? cleanText(body.promo_code, 40)?.toUpperCase() || null
          : existing.promo_code;
      const nextDiscountPct =
        body.discount_pct !== undefined
          ? Math.max(0, Math.min(95, Math.round(Number(body.discount_pct))))
          : existing.discount_pct;
      const nextCtaLabel =
        body.cta_label !== undefined ? cleanText(body.cta_label, 48) : existing.cta_label;
      const nextCtaUrl =
        body.cta_url !== undefined ? cleanText(body.cta_url, 320) : existing.cta_url;
      const nextPriority =
        body.priority_score !== undefined
          ? Math.max(1, Math.min(1000, Math.round(Number(body.priority_score))))
          : existing.priority_score;

      let nextStatus = existing.status;
      if (nextStatus === 'BUDGET_EXHAUSTED' && nextTotal > existing.spent_minor) {
        nextStatus = 'ACTIVE';
      }

      const updated: AdCampaignRecord = {
        ...existing,
        name: nextName,
        placement_slot: nextSlot,
        pricing_model: nextPricingModel,
        bid_minor: nextBidMinor,
        daily_budget_minor: nextDaily,
        total_budget_minor: nextTotal,
        scheduled_start_at: nextStart,
        scheduled_end_at: nextEnd,
        status: nextStatus,
        target_county: nextCounty,
        target_town: nextTown,
        radius_km: nextRadius,
        target_vertical: nextVertical,
        promo_code: nextPromoCode,
        discount_pct: nextDiscountPct,
        creative_title: nextTitle,
        creative_description: nextDesc,
        creative_image_url: nextImg,
        creative_media_type: nextMediaType,
        creative_video_url: nextMediaType === 'video' ? nextVideoUrl : null,
        cta_label: nextCtaLabel,
        cta_url: nextCtaUrl,
        priority_score: nextPriority,
        updated_at: nowIso,
      };

      const edited = changedGuardedFields(existing, updated);
      if (edited.length && !canEditCreative(existing, Date.parse(nowIso))) {
        throw new GuardError(403, 'EDIT_WINDOW_CLOSED', 'The 45-minute edit window for this ad has closed. Budget, schedule and status can still be changed.');
      }
      // Once published, each change to the ad itself keeps what it replaced.
      const version = Number(existing.advertisement_version || 1);
      const keepHistory = edited.length > 0 && Boolean(existing.published_at);
      if (keepHistory) {
        updated.advertisement_version = version + 1;
        updated.last_edited_at = nowIso;
      }

      const payload = { ok: true, campaign: updated };
      await runBatches(env.DB, [
        ...(keepHistory
          ? [
              env.DB.prepare(
                'INSERT INTO ad_campaign_versions (business_id, campaign_id, version, snapshot_json, edited_by, edited_at) VALUES (?, ?, ?, ?, ?, ?)'
              ).bind(businessId, existing.id, version, versionSnapshot(existing), effectiveActorUid(ctx), nowIso),
              env.DB.prepare(
                'UPDATE ad_campaigns SET advertisement_version = ?, last_edited_at = ? WHERE id = ? AND business_id = ?'
              ).bind(version + 1, nowIso, existing.id, businessId),
            ]
          : []),
        env.DB.prepare(
          `UPDATE ad_campaigns
           SET name = ?, placement_slot = ?, pricing_model = ?, bid_minor = ?,
               daily_budget_minor = ?, total_budget_minor = ?,
               scheduled_start_at = ?, scheduled_end_at = ?, status = ?,
               target_county = ?, target_town = ?, radius_km = ?, target_vertical = ?,
               promo_code = ?, discount_pct = ?, creative_title = ?, creative_description = ?,
               creative_image_url = ?, creative_media_type = ?, creative_video_url = ?, cta_label = ?, cta_url = ?, priority_score = ?, updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(
          updated.name,
          updated.placement_slot,
          updated.pricing_model,
          updated.bid_minor,
          updated.daily_budget_minor,
          updated.total_budget_minor,
          updated.scheduled_start_at,
          updated.scheduled_end_at,
          updated.status,
          updated.target_county,
          updated.target_town,
          updated.radius_km,
          updated.target_vertical,
          updated.promo_code,
          updated.discount_pct,
          updated.creative_title,
          updated.creative_description,
          updated.creative_image_url,
          updated.creative_media_type || 'image',
          updated.creative_video_url || null,
          updated.cta_label,
          updated.cta_url,
          updated.priority_score,
          nowIso,
          existing.id,
          businessId
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_campaigns',
          existing.id,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 200);
    });

    router.post('/api/v2/ads/campaigns/:id/status', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const existing = await getCampaignScoped(env.DB, businessId, params.id);
      const nextStatus = String(body.status || '').trim().toUpperCase() as AdCampaignStatus;
      if (!VALID_CAMPAIGN_STATUSES.has(nextStatus)) {
        throw new GuardError(400, 'INVALID_STATUS', 'Unsupported campaign status.');
      }

      const nowIso = new Date().toISOString();
      // The edit window starts the first time the ad goes out, and pausing does not restart it.
      const stamp = isPublishedStatus(nextStatus) && !existing.published_at ? publishStamp(nowIso) : null;
      const updated = { ...existing, ...stamp, status: nextStatus, updated_at: nowIso };
      const payload = { ok: true, campaign: updated };
      await runBatches(env.DB, [
        stamp
          ? env.DB.prepare(
              'UPDATE ad_campaigns SET status = ?, updated_at = ?, published_at = ?, standard_edit_deadline = ? WHERE id = ? AND business_id = ?'
            ).bind(nextStatus, nowIso, stamp.published_at, stamp.standard_edit_deadline, existing.id, businessId)
          : env.DB.prepare(
              'UPDATE ad_campaigns SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?'
            ).bind(nextStatus, nowIso, existing.id, businessId),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_campaigns',
          existing.id,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 200);
    });

    // 4. Campaign Analytics & ROAS
    router.get('/api/v2/ads/analytics', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rawBranch = cleanText(url.searchParams.get('branch_id'), 48);
      const branchFilter = rawBranch ? resolveBranchId(ctx, rawBranch) : null;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const days = Math.max(1, Math.min(90, Math.round(Number(url.searchParams.get('days') || 30))));
      const cutoffDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

      const campQuery = branchFilter
        ? env.DB.prepare(
            'SELECT * FROM ad_campaigns WHERE business_id = ? AND branch_id = ? ORDER BY spent_minor DESC LIMIT 100'
          ).bind(businessId, branchFilter)
        : env.DB.prepare(
            'SELECT * FROM ad_campaigns WHERE business_id = ? ORDER BY spent_minor DESC LIMIT 100'
          ).bind(businessId);

      const dailyQuery = branchFilter
        ? env.DB.prepare(
            `SELECT * FROM ad_daily_metrics
             WHERE business_id = ? AND branch_id = ? AND metric_date >= ?
             ORDER BY metric_date DESC LIMIT 180`
          ).bind(businessId, branchFilter, cutoffDate)
        : env.DB.prepare(
            `SELECT * FROM ad_daily_metrics
             WHERE business_id = ? AND metric_date >= ?
             ORDER BY metric_date DESC LIMIT 180`
          ).bind(businessId, cutoffDate);

      const [campRes, dailyRes] = await Promise.all([
        campQuery.all<AdCampaignRecord>(),
        dailyQuery.all<AdDailyMetricRecord>(),
      ]);

      const summary = computeAdAnalyticsSummary(campRes.results || [], dailyRes.results || []);
      return jsonResponse({ ok: true, business_id: businessId, days, summary });
    });

    // 5. Conversion Attribution & CPA Settlement
    router.post('/api/v2/ads/conversions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const externalOrderId = cleanText(body.external_order_id, 96);
      if (!externalOrderId) {
        throw new GuardError(400, 'ORDER_ID_REQUIRED', 'external_order_id is required.');
      }

      const sourceRaw = String(body.conversion_source || 'POS_SALE').trim().toUpperCase();
      const conversionSource: 'MARKETPLACE_ORDER' | 'POS_SALE' | 'EVENT_BOOKING' | 'SERVICE_BOOKING' | 'PROMO_REDEEM' =
        sourceRaw === 'MARKETPLACE_ORDER' ||
        sourceRaw === 'EVENT_BOOKING' ||
        sourceRaw === 'SERVICE_BOOKING' ||
        sourceRaw === 'PROMO_REDEEM'
          ? sourceRaw
          : sourceRaw === 'EVENT_TICKET'
            ? 'EVENT_BOOKING'
            : sourceRaw === 'BOOKING'
              ? 'SERVICE_BOOKING'
              : 'POS_SALE';

      const orderTotalMinor = Math.max(0, Math.round(Number(body.order_total_minor ?? 0)));
      const result = await recordAdConversion({
        env,
        businessId,
        branchId,
        legalEntityId,
        campaignId: cleanText(body.campaign_id, 64),
        clickToken: cleanText(body.click_token, 600),
        promoCode: cleanText(body.promo_code, 40),
        conversionSource,
        externalOrderId,
        orderTotalMinor,
        actorUid: effectiveActorUid(ctx),
        idempotencyKey: idemKey,
      });

      const payload = { ok: true, ...result };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_conversions',
          result.conversion.id,
          payload,
          result.conversion.created_at
        ),
      ]);
      return jsonResponse(payload, result.deduplicated ? 200 : 201);
    });

    // 6. Paid Event Promotion for the Consumer App
    router.get('/api/v2/ads/event-promos', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT * FROM ad_paid_event_promos
         WHERE business_id = ?
         ORDER BY created_at DESC LIMIT 60`
      )
        .bind(businessId)
        .all<AdPaidEventPromoRecord>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        promos: (res.results || []).map(omitCallbackTokenHash),
      });
    });

    router.post('/api/v2/ads/event-promos', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const eventId = cleanText(body.event_id, 64) || nextId('evt');
      const eventTitle = cleanText(body.event_title, 160);
      const county = cleanText(body.county, 64);
      const eventDate = cleanText(body.event_date, 32) || todayIsoDate();
      if (!eventTitle || !county) {
        throw new GuardError(400, 'EVENT_DETAILS_REQUIRED', 'event_title and county are required.');
      }

      const paymentMethod = body.payment_method === 'WALLET' ? 'WALLET' : 'MPESA_STK';
      const result = await createPaidEventPromoOrder({
        env,
        requestUrl: request.url,
        businessId,
        branchId,
        legalEntityId,
        ownerUid: effectiveActorUid(ctx),
        eventId,
        eventTitle,
        county,
        eventDate,
        venue: cleanText(body.venue, 120),
        description: cleanText(body.description, 320),
        shopName: cleanText(body.shop_name, 120),
        paymentMethod,
        phone: cleanText(body.phone, 24),
        mpesaReceiptOverride: ctx.is_platform_admin ? cleanText(body.mpesa_receipt, 64) : null,
        idempotencyKey: idemKey,
      });

      const payload = { ok: true, ...result };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'ad_paid_event_promos',
          result.promo.id,
          payload,
          result.promo.created_at
        ),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/ads/event-promos/:id/confirm', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const res = await confirmPaidEventPromoStk({
        env,
        businessId,
        promoId: params.id,
        mpesaReceipt: ctx.is_platform_admin ? cleanText(body.mpesa_receipt, 64) : null,
        resultCode:
          ctx.is_platform_admin && body.result_code !== undefined && body.result_code !== null
            ? Number(body.result_code)
            : undefined,
        actorUid: effectiveActorUid(ctx),
        requireDarajaQuery: !ctx.is_platform_admin,
      });

      return jsonResponse({ ok: true, ...res });
    });

    // 7. Public / Consumer Sponsored Placements & Telemetry (NEVER mixed into organic cheapest-first)
    router.get('/api/v2/ads/placements', async ({ env, url }) => {
      const slotParam = (cleanText(url.searchParams.get('slot'), 40) || 'all') as
        | AdPlacementSlot
        | 'all';
      const county = cleanText(url.searchParams.get('county'), 64);
      const town = cleanText(url.searchParams.get('town'), 80);
      const vertical = cleanText(url.searchParams.get('vertical'), 64);
      const query = cleanText(url.searchParams.get('q') || url.searchParams.get('query'), 100);
      const latRaw = url.searchParams.get('lat');
      const lngRaw = url.searchParams.get('lng');
      const lat = latRaw !== null && latRaw !== '' ? Number(latRaw) : null;
      const lng = lngRaw !== null && lngRaw !== '' ? Number(lngRaw) : null;
      const limit = Math.max(1, Math.min(20, Math.round(Number(url.searchParams.get('limit') || 12))));

      const [campRes, walletRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM ad_campaigns
           WHERE status IN ('ACTIVE', 'SCHEDULED')
           ORDER BY priority_score DESC, bid_minor DESC
           LIMIT 120`
        ).all<AdCampaignRecord>(),
        env.DB.prepare(
          `SELECT business_id, SUM(balance_minor) AS total_bal
           FROM ad_wallets
           GROUP BY business_id
           LIMIT 200`
        ).all<{ business_id: string; total_bal: number }>(),
      ]);

      const walletBalances = new Map<string, number>();
      for (const w of walletRes.results || []) {
        walletBalances.set(w.business_id, Math.max(0, Number(w.total_bal || 0)));
      }

      const nowIso = new Date().toISOString();
      const slots = selectSponsoredPlacementSlots({
        campaigns: campRes.results || [],
        walletBalancesByBusiness: walletBalances,
        nowIso,
        placement_slot: slotParam,
        county,
        town,
        vertical,
        query,
        lat: lat !== null && Number.isFinite(lat) ? lat : null,
        lng: lng !== null && Number.isFinite(lng) ? lng : null,
        limit,
      });

      return jsonResponse({
        ok: true,
        strictly_separated_from_organic: true,
        slots,
        hero_banners: slots.filter((s) => s.placement_slot === 'hero_banner'),
        featured_stores: slots.filter((s) => s.placement_slot === 'featured_store_row'),
        sponsored_products: slots.filter((s) => s.placement_slot === 'sponsored_product_slot'),
        featured_events: slots.filter((s) => s.placement_slot === 'featured_event_slot'),
        geo_spotlights: slots.filter((s) => s.placement_slot === 'geo_spotlight'),
      });
    });

    router.post('/api/v2/ads/events/impression', async ({ request, env }) => {
      const body = await readJsonBody(request);
      const campaignId = cleanText(body.campaign_id, 64);
      if (!campaignId) {
        throw new GuardError(400, 'CAMPAIGN_ID_REQUIRED', 'campaign_id is required.');
      }

      const res = await recordAdTelemetry({
        env,
        campaignId,
        eventType: 'IMPRESSION',
        surface: cleanText(body.surface, 32) || 'consumer_web',
        placementSlot: cleanText(body.placement_slot, 40),
        userAgent: request.headers.get('user-agent'),
        clientIp: extractClientIp(request),
        viewerId: cleanText(body.viewer_id, 96),
      });

      return jsonResponse(res, 200);
    });

    router.post('/api/v2/ads/events/click', async ({ request, env }) => {
      const body = await readJsonBody(request);
      const campaignId = cleanText(body.campaign_id, 64);
      if (!campaignId) {
        throw new GuardError(400, 'CAMPAIGN_ID_REQUIRED', 'campaign_id is required.');
      }

      const res = await recordAdTelemetry({
        env,
        campaignId,
        eventType: 'CLICK',
        surface: cleanText(body.surface, 32) || 'consumer_web',
        placementSlot: cleanText(body.placement_slot, 40),
        userAgent: request.headers.get('user-agent'),
        clientIp: extractClientIp(request),
        viewerId: cleanText(body.viewer_id, 96),
      });

      return jsonResponse(res, 200);
    });

    // 8. Safaricom Daraja STK Callback for Ad Wallet Top-ups & Event Promotions
    router.post('/api/v2/ads/mpesa/callback', async ({ request, env }) => {
      const body = await readJsonBody(request);
      const parsed = parseStkCallbackPayload(body);
      const checkoutRequestId = cleanText(parsed.checkoutRequestId, 96);
      if (!checkoutRequestId) {
        return jsonResponse({ ResultCode: 0, ResultDesc: 'Accepted' }, 200);
      }

      const providedCallbackToken = extractCallbackTokenFromRequestUrl(request.url);
      const walletTx = await env.DB.prepare(
        'SELECT id, business_id FROM ad_wallet_transactions WHERE checkout_request_id = ? LIMIT 1'
      )
        .bind(checkoutRequestId)
        .first<{ id: string; business_id: string }>()
        .catch(() => null);

      if (walletTx) {
        await confirmAdWalletTopupTx({
          env,
          businessId: walletTx.business_id,
          txId: walletTx.id,
          checkoutRequestId,
          mpesaReceipt: parsed.mpesaReceipt || null,
          resultDesc: parsed.resultDesc,
          actorUid: 'mpesa_callback',
          queryDarajaIfPending: true,
          requireDarajaQuery: true,
          isCallback: true,
          providedCallbackToken,
          callbackAmountProvided: parsed.amountProvided,
          callbackAmount: parsed.amount,
        }).catch(() => undefined);
      } else {
        const eventPromo = await env.DB.prepare(
          'SELECT id, business_id FROM ad_paid_event_promos WHERE checkout_request_id = ? LIMIT 1'
        )
          .bind(checkoutRequestId)
          .first<{ id: string; business_id: string }>()
          .catch(() => null);
        if (eventPromo) {
          await confirmPaidEventPromoStk({
            env,
            businessId: eventPromo.business_id,
            promoId: eventPromo.id,
            checkoutRequestId,
            mpesaReceipt: parsed.mpesaReceipt || null,
            actorUid: 'mpesa_callback',
            requireDarajaQuery: true,
            isCallback: true,
            providedCallbackToken,
            callbackAmountProvided: parsed.amountProvided,
            callbackAmount: parsed.amount,
          }).catch(() => undefined);
        }
      }

      return jsonResponse({ ResultCode: 0, ResultDesc: 'Accepted' }, 200);
    });
  },
};
