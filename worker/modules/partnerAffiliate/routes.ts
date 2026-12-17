import {
  aggregatePartnerPerformance,
  buildPartnerReceiptJournalData,
  reconcilePartnerStatement,
  verifySignedClickToken,
} from '../../../src/shared/partnerAffiliate/engine.ts';
import {
  evaluatePartnerStockFreshness,
  parsePartnerConversionReport,
  PartnerFeedValidationError,
  validateSafeExternalUrl,
} from '../../../src/shared/partnerAffiliate/feedParsers.ts';
import type {
  PartnerCatalogItemRecord,
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerFeedFormat,
  PartnerFeedRunRecord,
  PartnerListingType,
  PartnerReconciliationLineRecord,
  PartnerReconciliationRecord,
  PartnerRuleKey,
  PartnerRuleRecord,
  PartnerSettlementChannel,
  PartnerStatus,
} from '../../../src/shared/partnerAffiliate/types.ts';
import {
  createTenantRepository,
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
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';
import {
  createSignedPartnerClick,
  ensurePartnerAffiliateCoa,
  getPartnerByIdScoped,
  hydratePartnerRow,
  importPartnerReportRows,
  ingestPartnerFeed,
  loadEffectivePartnerConfig,
  postPartnerJournalSafe,
  recordAndAccrueConversion,
  resolvePartnerSigningSecret,
  reversePartnerConversionRecord,
  sha256HexString,
  syncPartnerImagesToR2,
  verifyPostbackSignatureIfConfigured,
} from './service.ts';

const VALID_RULE_KEYS = new Set<PartnerRuleKey>([
  'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES',
  'AFFILIATE_DEFAULT_RETENTION_DAYS',
  'PARTNER_COMMISSION_TAX_APPLICABLE',
  'PARTNER_SYNC_MAX_ITEMS_PER_RUN',
  'PARTNER_IMAGE_SYNC_MAX_PER_RUN',
]);

const VALID_LISTING_TYPES = new Set<PartnerListingType>(['partner', 'affiliate']);
const VALID_STATUSES = new Set<PartnerStatus>(['ONBOARDING', 'ACTIVE', 'PAUSED', 'SUSPENDED']);
const VALID_FEED_FORMATS = new Set<PartnerFeedFormat>(['CSV', 'JSON', 'XML', 'NONE']);
const VALID_CHANNELS = new Set<PartnerSettlementChannel>(['cash', 'mpesa', 'bank']);

function scopePartnerIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const op = (cleanText(operation, 64) || 'operation').replace(/[^a-zA-Z0-9:_-]/g, '_');
  const branch = (cleanText(branchId, 48) || 'main').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `partner:${op}:${branch}:${rawKey}`;
}

function assertPartnerBranch(partner: { branch_id?: string | null }, branchId: string): void {
  if (String(partner.branch_id || 'main') !== branchId) {
    throw new GuardError(409, 'PARTNER_BRANCH_MISMATCH', 'Partner belongs to a different branch.');
  }
}

export const partnerAffiliateModule: WorkerModule = {
  name: 'partner_affiliate',
  register(router) {
    // 1. Effective-dated Partner Rules
    router.get('/api/v2/partners/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOf = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      const { rules, config } = await loadEffectivePartnerConfig(env.DB, businessId, branchId, asOf);
      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId, as_of_date: asOf, config, rules });
    });

    router.post('/api/v2/partners/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      requirePermission(ctx, 'branches.manage', branchId);

      const ruleKey = String(body.rule_key || '').trim() as PartnerRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported partner rule_key.');
      }
      const unitMap: Record<PartnerRuleKey, PartnerRuleRecord['unit']> = {
        PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES: 'minutes',
        AFFILIATE_DEFAULT_RETENTION_DAYS: 'days',
        PARTNER_COMMISSION_TAX_APPLICABLE: 'flag',
        PARTNER_SYNC_MAX_ITEMS_PER_RUN: 'count',
        PARTNER_IMAGE_SYNC_MAX_PER_RUN: 'count',
      };
      const valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      if (effectiveTo && effectiveTo < effectiveFrom) {
        throw new GuardError(400, 'INVALID_EFFECTIVE_WINDOW', 'effective_to cannot precede effective_from.');
      }
      const idemKey = scopePartnerIdempotencyKey(
        `rules:upsert:${ruleKey}:${effectiveFrom}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('prul');

      const resultPayload = {
        ok: true,
        rule: {
          id,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          unit: unitMap[ruleKey],
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          active: 1,
          notes: cleanText(body.notes, 240),
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO partner_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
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
          unitMap[ruleKey],
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          cleanText(body.notes, 240),
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'partner_rules', id, resultPayload, nowIso),
      ]);

      return jsonResponse(resultPayload, 201);
    });

    // 2. Partner Onboarding CRUD
    router.get('/api/v2/partners', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const status = cleanText(url.searchParams.get('status'), 24);
      const nowIso = new Date().toISOString();

      const tenantRepo = createTenantRepository(env, ctx, businessId);
      const rows = await tenantRepo.listScoped<Parameters<typeof hydratePartnerRow>[0]>('partners', {
        branchId: requestedBranchId || undefined,
        filters: status ? { status } : undefined,
        orderBy: 'updated_at',
        direction: 'DESC',
        limit: 100,
      });

      const partners = rows.map((row) => {
        const hydrated = hydratePartnerRow(row);
        const freshness = evaluatePartnerStockFreshness({
          syncedAtIso: hydrated.last_feed_sync_at,
          nowIso,
          freshnessTtlMinutes: hydrated.freshness_ttl_minutes,
          listingType: hydrated.listing_type,
        });
        return {
          ...hydrated,
          feed_is_fresh: freshness.stock_is_live,
          feed_freshness_label: freshness.display_label,
        };
      });

      return jsonResponse({ ok: true, partners });
    });

    router.post('/api/v2/partners', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);

      const partnerCode = String(body.partner_code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '_')
        .slice(0, 40);
      const name = cleanText(body.name, 120);
      if (!partnerCode || !name) {
        throw new GuardError(400, 'INVALID_PARTNER', 'partner_code and name are required.');
      }
      const idemKey = scopePartnerIdempotencyKey(`partner:create:${partnerCode}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const listingType = String(body.listing_type || 'partner').trim() as PartnerListingType;
      if (!VALID_LISTING_TYPES.has(listingType)) {
        throw new GuardError(400, 'INVALID_LISTING_TYPE', "listing_type must be 'partner' or 'affiliate'.");
      }
      const status = String(body.status || 'ACTIVE').trim() as PartnerStatus;
      if (!VALID_STATUSES.has(status)) {
        throw new GuardError(400, 'INVALID_PARTNER_STATUS', 'Invalid partner status.');
      }
      const feedFormat = String(body.feed_format || 'JSON').trim().toUpperCase() as PartnerFeedFormat;
      if (!VALID_FEED_FORMATS.has(feedFormat)) {
        throw new GuardError(400, 'INVALID_FEED_FORMAT', 'feed_format must be CSV, JSON, XML, or NONE.');
      }
      const settlementChannel = String(body.settlement_channel || 'mpesa').trim() as PartnerSettlementChannel;
      if (!VALID_CHANNELS.has(settlementChannel)) {
        throw new GuardError(400, 'INVALID_CHANNEL', 'settlement_channel must be cash, mpesa, or bank.');
      }

      const rawFeedUrl = cleanText(body.feed_url, 512);
      const feedUrl = rawFeedUrl ? validateSafeExternalUrl(rawFeedUrl) : null;
      if (rawFeedUrl && !feedUrl) {
        throw new GuardError(400, 'UNSAFE_FEED_URL', 'feed_url must be a valid public http(s) URL.');
      }

      const rawDeepLinkBase = cleanText(body.deep_link_base_url, 512);
      const deepLinkBase = rawDeepLinkBase ? validateSafeExternalUrl(rawDeepLinkBase) : null;
      if (rawDeepLinkBase && !deepLinkBase) {
        throw new GuardError(400, 'UNSAFE_DEEP_LINK_URL', 'deep_link_base_url must be a valid public http(s) URL.');
      }

      const { config } = await loadEffectivePartnerConfig(env.DB, businessId, branchId);
      const syncIntervalMin = Math.max(5, Math.min(10080, Math.round(Number(body.sync_interval_minutes ?? 60))));
      const freshnessTtlMin = Math.max(
        1,
        Math.min(10080, Math.round(Number(body.freshness_ttl_minutes ?? config.default_freshness_ttl_minutes)))
      );
      const retentionDays = Math.max(
        1,
        Math.min(365, Math.round(Number(body.retention_window_days ?? config.default_retention_window_days)))
      );

      const postbackSecretRaw = cleanText(body.postback_secret, 128);
      const postbackSecretHash = postbackSecretRaw ? await sha256HexString(postbackSecretRaw) : null;
      const feedAuthHeader = cleanText(body.feed_auth_header, 256);

      const id = nextId('prt');
      const nowIso = new Date().toISOString();

      await ensurePartnerAffiliateCoa(env.DB, businessId, nowIso);

      const resultPayload = {
        ok: true,
        partner: hydratePartnerRow({
          id,
          business_id: businessId,
          branch_id: branchId,
          partner_code: partnerCode,
          name,
          listing_type: listingType,
          status,
          feed_format: feedFormat,
          feed_url: feedUrl,
          feed_auth_header: feedAuthHeader,
          sync_interval_minutes: syncIntervalMin,
          freshness_ttl_minutes: freshnessTtlMin,
          retention_window_days: retentionDays,
          deep_link_base_url: deepLinkBase,
          postback_secret_hash: postbackSecretHash,
          settlement_currency: cleanText(body.settlement_currency, 8)?.toUpperCase() || 'KES',
          settlement_channel: settlementChannel,
          last_feed_sync_at: null,
          last_feed_status: null,
          last_feed_error: null,
          notes: cleanText(body.notes, 300),
          created_by: effectiveActorUid(ctx),
          created_at: nowIso,
          updated_at: nowIso,
        }),
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO partners (
            id, business_id, branch_id, partner_code, name, listing_type, status,
            feed_format, feed_url, feed_auth_header, sync_interval_minutes,
            freshness_ttl_minutes, retention_window_days, deep_link_base_url,
            postback_secret_hash, settlement_currency, settlement_channel,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          businessId,
          branchId,
          partnerCode,
          name,
          listingType,
          status,
          feedFormat,
          feedUrl,
          feedAuthHeader,
          syncIntervalMin,
          freshnessTtlMin,
          retentionDays,
          deepLinkBase,
          postbackSecretHash,
          cleanText(body.settlement_currency, 8)?.toUpperCase() || 'KES',
          settlementChannel,
          cleanText(body.notes, 300),
          idemKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'partners', id, resultPayload, nowIso),
      ]);

      return jsonResponse(resultPayload, 201);
    });

    router.patch('/api/v2/partners/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const existing = await getPartnerByIdScoped(env.DB, businessId, params.id);
      const existingBranchId = String(existing.branch_id || 'main');
      requirePermission(ctx, 'branches.manage', existingBranchId);
      const idemKey = scopePartnerIdempotencyKey(`partner:update:${existing.id}`, existingBranchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      const nextStatus =
        body.status !== undefined ? (String(body.status) as PartnerStatus) : existing.status;
      if (!VALID_STATUSES.has(nextStatus)) {
        throw new GuardError(400, 'INVALID_PARTNER_STATUS', 'Invalid partner status.');
      }

      const rawFeedUrl = body.feed_url !== undefined ? cleanText(body.feed_url, 512) : existing.feed_url;
      const feedUrl = rawFeedUrl ? validateSafeExternalUrl(rawFeedUrl) : null;
      if (rawFeedUrl && !feedUrl) {
        throw new GuardError(400, 'UNSAFE_FEED_URL', 'feed_url must be a valid public http(s) URL.');
      }

      const rawDeep =
        body.deep_link_base_url !== undefined
          ? cleanText(body.deep_link_base_url, 512)
          : existing.deep_link_base_url;
      const deepLinkBase = rawDeep ? validateSafeExternalUrl(rawDeep) : null;
      if (rawDeep && !deepLinkBase) {
        throw new GuardError(400, 'UNSAFE_DEEP_LINK_URL', 'deep_link_base_url must be a valid public http(s) URL.');
      }

      const postbackSecretRaw = cleanText(body.postback_secret, 128);
      const postbackHash = postbackSecretRaw
        ? await sha256HexString(postbackSecretRaw)
        : existing.postback_secret_hash;

      const nowIso = new Date().toISOString();
      const updated = {
        ...existing,
        name: cleanText(body.name, 120) || existing.name,
        status: nextStatus,
        feed_format:
          body.feed_format && VALID_FEED_FORMATS.has(String(body.feed_format) as PartnerFeedFormat)
            ? (String(body.feed_format) as PartnerFeedFormat)
            : existing.feed_format,
        feed_url: feedUrl,
        feed_auth_header:
          body.feed_auth_header !== undefined
            ? cleanText(body.feed_auth_header, 256)
            : existing.feed_auth_header,
        sync_interval_minutes: Math.max(
          5,
          Math.min(10080, Math.round(Number(body.sync_interval_minutes ?? existing.sync_interval_minutes)))
        ),
        freshness_ttl_minutes: Math.max(
          1,
          Math.min(10080, Math.round(Number(body.freshness_ttl_minutes ?? existing.freshness_ttl_minutes)))
        ),
        retention_window_days: Math.max(
          1,
          Math.min(365, Math.round(Number(body.retention_window_days ?? existing.retention_window_days)))
        ),
        deep_link_base_url: deepLinkBase,
        postback_secret_hash: postbackHash,
        notes: body.notes !== undefined ? cleanText(body.notes, 300) : existing.notes,
        updated_at: nowIso,
      };

      const resultPayload = { ok: true, partner: hydratePartnerRow(updated) };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE partners
           SET name = ?, status = ?, feed_format = ?, feed_url = ?, feed_auth_header = ?,
               sync_interval_minutes = ?, freshness_ttl_minutes = ?, retention_window_days = ?,
               deep_link_base_url = ?, postback_secret_hash = ?, notes = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          updated.name,
          updated.status,
          updated.feed_format,
          updated.feed_url,
          updated.feed_auth_header,
          updated.sync_interval_minutes,
          updated.freshness_ttl_minutes,
          updated.retention_window_days,
          updated.deep_link_base_url,
          updated.postback_secret_hash,
          updated.notes,
          nowIso,
          existing.id,
          businessId,
          existingBranchId
        ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'partners', existing.id, resultPayload, nowIso),
      ]);

      return jsonResponse(resultPayload);
    });

    // 3. Commission Schedules per Partner & Category
    router.get('/api/v2/partners/schedules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);

      const schedules = await createTenantRepository(env, ctx, businessId)
        .listScoped<PartnerCommissionScheduleRecord>('partner_commission_schedules', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { partner_id: partnerId } : undefined,
          orderBy: 'partner_id ASC, priority ASC, effective_from DESC',
          limit: 100,
        });
      return jsonResponse({ ok: true, schedules });
    });

    router.post('/api/v2/partners/schedules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);

      const partnerId = cleanText(body.partner_id, 64);
      if (!partnerId) {
        throw new GuardError(400, 'MISSING_PARTNER_ID', 'partner_id is required.');
      }
      const schedulePartner = await getPartnerByIdScoped(env.DB, businessId, partnerId);
      assertPartnerBranch(schedulePartner, branchId);

      const category = cleanText(body.category, 80) || '*';
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      if (effectiveTo && effectiveTo < effectiveFrom) {
        throw new GuardError(400, 'INVALID_EFFECTIVE_WINDOW', 'effective_to cannot precede effective_from.');
      }
      const idemKey = scopePartnerIdempotencyKey(
        `schedule:create:${partnerId}:${category}:${effectiveFrom}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      const rateBps = Math.max(0, Math.min(10000, Math.round(Number(body.rate_bps ?? 0))));
      const fixedFeeMinor = Math.max(0, Math.round(Number(body.fixed_fee_minor ?? 0)));
      const priority = Math.max(1, Math.min(1000, Math.round(Number(body.priority ?? (category === '*' ? 100 : 50)))));
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const id = nextId('psch');
      const nowIso = new Date().toISOString();

      const schedule: PartnerCommissionScheduleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        partner_id: partnerId,
        category,
        rate_bps: rateBps,
        fixed_fee_minor: fixedFeeMinor,
        currency: cleanText(body.currency, 8)?.toUpperCase() || 'KES',
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        priority,
        verification_status: verificationStatus,
        active,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const resultPayload = { ok: true, schedule };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO partner_commission_schedules (
            id, business_id, branch_id, partner_id, category, rate_bps, fixed_fee_minor,
            currency, effective_from, effective_to, priority, verification_status, active,
            notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, partner_id, category, effective_from) DO UPDATE SET
            rate_bps = excluded.rate_bps,
            fixed_fee_minor = excluded.fixed_fee_minor,
            effective_to = excluded.effective_to,
            priority = excluded.priority,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          partnerId,
          category,
          rateBps,
          fixedFeeMinor,
          schedule.currency,
          effectiveFrom,
          effectiveTo,
          priority,
          verificationStatus,
          active,
          schedule.notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'partner_commission_schedules',
          id,
          resultPayload,
          nowIso
        ),
      ]);

      return jsonResponse(resultPayload, 201);
    });

    // 4. Catalogue Feed Import, Scheduled Sync Enqueue, R2 Image Sync, & Live Stock View
    router.post('/api/v2/partners/:id/feeds/import', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const partner = await getPartnerByIdScoped(env.DB, businessId, params.id);
      assertPartnerBranch(partner, branchId);
      const format = (cleanText(body.format, 8)?.toUpperCase() || partner.feed_format) as PartnerFeedFormat;
      if (!VALID_FEED_FORMATS.has(format)) {
        throw new GuardError(400, 'INVALID_FEED_FORMAT', 'format must be CSV, JSON, XML, or NONE.');
      }
      const payloadText = typeof body.payload === 'string' ? body.payload : null;
      const idemKey = scopePartnerIdempotencyKey(`feed:import:${partner.id}:${format}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      const res = await ingestPartnerFeed({
        env,
        businessId,
        branchId,
        partner,
        format,
        payloadText,
        triggerKind: payloadText ? 'MANUAL_UPLOAD' : 'MANUAL_URL',
        actorUid: effectiveActorUid(ctx),
        idempotencyKey: idemKey,
      });

      const out = { ok: true, ...res };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idemKey,
        'partner_feed_runs',
        res.run.id,
        out,
        new Date().toISOString()
      ).run();

      return jsonResponse(out, 201);
    });

    router.post('/api/v2/partners/:id/feeds/enqueue-sync', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const partner = await getPartnerByIdScoped(env.DB, businessId, params.id);
      assertPartnerBranch(partner, branchId);
      const idemKey = scopePartnerIdempotencyKey(`feed:enqueue:${partner.id}`, branchId, rawIdemKey);
      const bus = new D1JobBus(env.DB);
      const enq = await bus.enqueue({
        business_id: businessId,
        branch_id: branchId,
        type: 'partner_feed_sync',
        payload: { partner_id: partner.id },
        idempotency_key: `manual_pfeed:${idemKey}`,
      });

      return jsonResponse({ ok: true, job: enq.job, deduplicated: enq.deduplicated }, 201);
    });

    router.get('/api/v2/partners/:id/feeds/runs', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const tenantRepo = createTenantRepository(env, ctx, businessId);
      const partner = await tenantRepo.requireScopedById<{ id: string; branch_id?: string | null }>('partners', params.id, {
        branchId: requestedBranchId || undefined,
      });
      const runs = await tenantRepo.listScoped<PartnerFeedRunRecord>('partner_feed_runs', {
        branchId: String(partner.branch_id || requestedBranchId || ''),
        filters: { partner_id: String(partner.id) },
        orderBy: 'started_at',
        direction: 'DESC',
        limit: 30,
      });

      return jsonResponse({ ok: true, runs });
    });

    router.post('/api/v2/partners/:id/images/sync', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const partner = await getPartnerByIdScoped(env.DB, businessId, params.id);
      assertPartnerBranch(partner, branchId);

      const itemIds = Array.isArray(body.item_ids)
        ? body.item_ids.slice(0, 5).map((v) => String(v))
        : undefined;
      const syncRes = await syncPartnerImagesToR2({
        env,
        businessId,
        branchId,
        partnerId: partner.id,
        itemIds,
        maxImages: 5,
        allowCanonicalMediaWrite: resolveConsolidatedOrBranchScope(ctx, null) === '__consolidated__',
        actorUid: effectiveActorUid(ctx),
      });
      return jsonResponse({ ok: true, ...syncRes });
    });

    router.get('/api/v2/partners/catalog', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      const branchId = resolveBranchId(ctx, requestedBranchId);
      requirePermission(ctx, 'reports.view', branchId);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);
      const nowIso = cleanText(url.searchParams.get('as_of_iso'), 40) || new Date().toISOString();
      const tenantRepo = createTenantRepository(env, ctx, businessId);

      const [partners, items, cfgRes] = await Promise.all([
        tenantRepo.listScoped<Parameters<typeof hydratePartnerRow>[0]>('partners', {
          branchId: requestedBranchId || undefined,
          orderBy: 'updated_at',
          direction: 'DESC',
          limit: 100,
        }),
        tenantRepo.listScoped<PartnerCatalogItemRecord>('partner_catalog_items', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { partner_id: partnerId } : undefined,
          orderBy: 'updated_at',
          direction: 'DESC',
          limit: 120,
        }),
        loadEffectivePartnerConfig(env.DB, businessId, branchId, nowIso.slice(0, 10)),
      ]);

      const partnerMap = new Map(
        partners.map((p) => [p.id, hydratePartnerRow(p)])
      );

      const itemsWithPartner = items
        .filter((item) => partnerMap.get(item.partner_id)?.branch_id === item.branch_id)
        .map((item) => {
        const partner = partnerMap.get(item.partner_id)!;
        const ttl = partner.freshness_ttl_minutes || cfgRes.config.default_freshness_ttl_minutes;
        const freshness = evaluatePartnerStockFreshness({
          syncedAtIso: item.feed_synced_at,
          nowIso,
          freshnessTtlMinutes: ttl,
          reportedStockQty: item.reported_stock_qty,
          listingType: partner.listing_type || 'partner',
        });
        return {
          ...item,
          partner_code: partner.partner_code,
          partner_name: partner.name,
          listing_type: partner.listing_type,
          stock_is_live: freshness.stock_is_live,
          freshness_status: freshness.freshness_status,
          stock_age_minutes: freshness.age_minutes,
          stock_display_label: freshness.display_label,
        };
      });

      return jsonResponse({ ok: true, as_of_iso: nowIso, items: itemsWithPartner });
    });

    // 5. Deep Links & Signed Click Tracking
    router.post('/api/v2/partners/clicks/sign', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const partnerId = cleanText(body.partner_id, 64);
      if (!partnerId) {
        throw new GuardError(400, 'MISSING_PARTNER_ID', 'partner_id is required.');
      }
      const partner = await getPartnerByIdScoped(env.DB, businessId, partnerId);
      assertPartnerBranch(partner, branchId);

      const res = await createSignedPartnerClick({
        env,
        businessId,
        branchId,
        partner,
        partnerItemId: cleanText(body.partner_item_id, 64),
        canonicalId: cleanText(body.canonical_id, 64),
        targetUrl: cleanText(body.target_url, 512),
        shopperUid: cleanText(body.shopper_uid, 64) || effectiveActorUid(ctx),
        referralTag: cleanText(body.referral_tag, 96),
        utmSource: cleanText(body.utm_source, 64),
        utmCampaign: cleanText(body.utm_campaign, 64),
      });

      return jsonResponse({ ok: true, ...res }, 201);
    });

    router.get('/api/v2/partners/clicks', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);
      const clicks = await createTenantRepository(env, ctx, businessId)
        .listScoped<PartnerClickRecord>('partner_clicks', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { partner_id: partnerId } : undefined,
          orderBy: 'clicked_at',
          direction: 'DESC',
          limit: 100,
        });
      return jsonResponse({ ok: true, clicks });
    });

    // Public Signed Click Tracking Resolver / Redirect
    router.get('/api/v2/partners/c/:token', async ({ env, params, url }) => {
      const clickToken = params.token;
      const secret = await resolvePartnerSigningSecret(env);
      const verified = await verifySignedClickToken(clickToken, secret);
      if (!verified.valid || !verified.payload) {
        throw new GuardError(403, 'INVALID_CLICK_SIGNATURE', 'Signed click token verification failed.');
      }

      const clickRow = await env.DB.prepare(
        'SELECT * FROM partner_clicks WHERE click_token = ? LIMIT 1'
      )
        .bind(clickToken)
        .first<PartnerClickRecord>();

      if (!clickRow) {
        throw new GuardError(404, 'CLICK_NOT_FOUND', 'Signed click token not recorded.');
      }

      const nowIso = new Date().toISOString();
      const expired = Date.parse(nowIso) > Date.parse(clickRow.expires_at);
      if (url.searchParams.get('redirect') === '1') {
        const safeUrl = validateSafeExternalUrl(clickRow.deep_link_url);
        if (!safeUrl) {
          throw new GuardError(400, 'UNSAFE_REDIRECT', 'Click target URL is invalid.');
        }
        return Response.redirect(safeUrl, 302);
      }

      return jsonResponse({
        ok: true,
        signature_verified: true,
        within_retention_window: !expired,
        click: clickRow,
      });
    });

    // 6. Conversion Postback, Manual Report Import, & Cancellation/Return Reversals
    router.post('/api/v2/partners/postback', async ({ request, env }) => {
      const rawText = await request.text();
      let body: Record<string, unknown> = {};
      if (rawText.trim()) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>;
          }
        } catch {
          throw new GuardError(400, 'INVALID_JSON', 'Postback payload must be valid JSON.');
        }
      }

      const partnerId = cleanText(body.partner_id, 64);
      const partnerCode = cleanText(body.partner_code, 40)?.toUpperCase();
      let businessId: string;
      let branchId = cleanText(body.branch_id, 48) || 'main';
      let legalEntityId: string | null = null;
      let actorUid = 'partner_postback';
      let partnerRow: Parameters<typeof hydratePartnerRow>[0] | null = null;

      // Authenticate either via partner postback secret/HMAC OR an authorized Maze business session
      const hasPartnerAuthHeaders =
        Boolean(request.headers.get('x-partner-signature')) ||
        Boolean(request.headers.get('x-partner-secret'));

      if (hasPartnerAuthHeaders) {
        if (partnerId) {
          partnerRow = await env.DB.prepare('SELECT * FROM partners WHERE id = ? LIMIT 1')
            .bind(partnerId)
            .first<Parameters<typeof hydratePartnerRow>[0]>();
        } else if (partnerCode && cleanText(body.business_id, 64)) {
          partnerRow = await env.DB.prepare(
            'SELECT * FROM partners WHERE business_id = ? AND partner_code = ? LIMIT 1'
          )
            .bind(cleanText(body.business_id, 64), partnerCode)
            .first<Parameters<typeof hydratePartnerRow>[0]>();
        }
        if (!partnerRow) {
          throw new GuardError(404, 'PARTNER_NOT_FOUND', 'Partner not found for postback.');
        }
        const okSig = await verifyPostbackSignatureIfConfigured(partnerRow, request, rawText);
        if (!okSig) {
          throw new GuardError(401, 'INVALID_POSTBACK_SIGNATURE', 'Partner postback signature/secret verification failed.');
        }
        businessId = partnerRow.business_id;
        branchId = partnerRow.branch_id || 'main';
        actorUid = `postback:${partnerRow.partner_code}`;
      } else {
        const ctx = await requireBusiness(request, env);
        businessId = resolveBusinessId(ctx, body.business_id);
        branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'sales.create', branchId);
        legalEntityId = resolveLegalEntityId(ctx, branchId);
        actorUid = effectiveActorUid(ctx);
        if (partnerId) {
          partnerRow = await getPartnerByIdScoped(env.DB, businessId, partnerId);
        } else if (partnerCode) {
          partnerRow = await env.DB.prepare(
            'SELECT * FROM partners WHERE business_id = ? AND partner_code = ? LIMIT 1'
          )
            .bind(businessId, partnerCode)
            .first<Parameters<typeof hydratePartnerRow>[0]>();
        }
        if (!partnerRow) {
          throw new GuardError(404, 'PARTNER_NOT_FOUND', 'Partner not found for postback.');
        }
        assertPartnerBranch(partnerRow, branchId);
      }

      const rawIdemKey = requireIdempotencyKey(request, body);
      const externalOrderId = cleanText(body.external_order_id, 96);
      if (!externalOrderId) {
        throw new GuardError(400, 'MISSING_ORDER_ID', 'external_order_id is required.');
      }

      const eventType = String(body.event_type || body.status || 'APPROVED').trim().toUpperCase();
      const idemKey = scopePartnerIdempotencyKey(
        `postback:${partnerRow!.id}:${externalOrderId}:${eventType}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      if (eventType === 'CANCELLED' || eventType === 'RETURNED' || eventType === 'REVERSED') {
        const existingConv = await env.DB.prepare(
          'SELECT id FROM partner_conversions WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND external_order_id = ? LIMIT 1'
        )
          .bind(businessId, partnerRow.id, branchId, externalOrderId)
          .first<{ id: string }>();
        if (!existingConv) {
          throw new GuardError(404, 'CONVERSION_NOT_FOUND', 'Cannot reverse unknown external_order_id.');
        }
        const rev = await reversePartnerConversionRecord({
          env,
          businessId,
          branchId,
          legalEntityId,
          conversionId: existingConv.id,
          reverseCommissionMinor:
            body.reverse_commission_minor !== undefined ? Number(body.reverse_commission_minor) : null,
          reason: cleanText(body.reason, 200) || `Postback ${eventType}`,
          actorUid,
          idempotencyKey: idemKey,
        });
        const out = { ok: true, reversed: true, ...rev };
        await buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'partner_conversions',
          existingConv.id,
          out,
          new Date().toISOString()
        ).run();
        return jsonResponse(out);
      }

      const orderTotalMinor = Math.max(0, Math.round(Number(body.order_total_minor ?? 0)));
      const res = await recordAndAccrueConversion({
        env,
        businessId,
        branchId,
        legalEntityId,
        partner: partnerRow,
        externalOrderId,
        orderTotalMinor,
        category: cleanText(body.category, 80),
        clickToken: cleanText(body.click_token, 512),
        referralTag: cleanText(body.referral_tag, 96),
        shopperHash: cleanText(body.shopper_hash, 128),
        overrideCommissionMinor:
          body.commission_minor !== undefined && body.commission_minor !== null
            ? Number(body.commission_minor)
            : null,
        status: eventType === 'PENDING' ? 'PENDING' : 'APPROVED',
        source: 'POSTBACK',
        convertedAtIso: cleanText(body.converted_at, 40) || new Date().toISOString(),
        actorUid,
        idempotencyKey: idemKey,
      });

      const out = { ok: true, ...res };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idemKey,
        'partner_conversions',
        res.conversion.id,
        out,
        new Date().toISOString()
      ).run();

      return jsonResponse(out, res.deduplicated ? 200 : 201);
    });

    router.get('/api/v2/partners/conversions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);
      const conversions = await createTenantRepository(env, ctx, businessId)
        .listScoped<PartnerConversionRecord>('partner_conversions', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { partner_id: partnerId } : undefined,
          orderBy: 'converted_at',
          direction: 'DESC',
          limit: 120,
        });
      return jsonResponse({ ok: true, conversions });
    });

    router.post('/api/v2/partners/:id/conversions/import', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const partner = await getPartnerByIdScoped(env.DB, businessId, params.id);
      assertPartnerBranch(partner, branchId);
      const format = cleanText(body.format, 8)?.toUpperCase() === 'JSON' ? 'JSON' : 'CSV';
      const rawText = typeof body.payload === 'string' ? body.payload : '';
      const idemKey = scopePartnerIdempotencyKey(
        `conversion:import:${partner.id}:${format}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      try {
        const res = await importPartnerReportRows({
          env,
          businessId,
          branchId,
          legalEntityId: resolveLegalEntityId(ctx, branchId),
          partner,
          format,
          rawText,
          actorUid: effectiveActorUid(ctx),
          idempotencyKey: idemKey,
        });
        const out = { ok: true, ...res };
        await buildIdempotencyStatement(
          env.DB,
          businessId,
          idemKey,
          'partner_conversions',
          partner.id,
          out,
          new Date().toISOString()
        ).run();
        return jsonResponse(out, 201);
      } catch (err) {
        if (err instanceof PartnerFeedValidationError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });

    router.post('/api/v2/partners/conversions/:id/reverse', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales:write', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const existingConversion = await env.DB.prepare(
        'SELECT id, partner_id FROM partner_conversions WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      ).bind(params.id, businessId, branchId).first<{ id: string; partner_id: string }>();
      if (!existingConversion) {
        throw new GuardError(404, 'CONVERSION_NOT_FOUND', 'Partner conversion record not found.');
      }
      const conversionPartner = await getPartnerByIdScoped(env.DB, businessId, existingConversion.partner_id);
      assertPartnerBranch(conversionPartner, branchId);
      const idemKey = scopePartnerIdempotencyKey(
        `conversion:reverse:${existingConversion.id}:${conversionPartner.id}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);

      const reason = cleanText(body.reason, 200) || 'Customer return / order cancellation';
      const rev = await reversePartnerConversionRecord({
        env,
        businessId,
        branchId,
        legalEntityId: resolveLegalEntityId(ctx, branchId),
        conversionId: params.id,
        reverseCommissionMinor:
          body.reverse_commission_minor !== undefined && body.reverse_commission_minor !== null
            ? Number(body.reverse_commission_minor)
            : null,
        reverseTaxMinor:
          body.reverse_tax_minor !== undefined && body.reverse_tax_minor !== null
            ? Number(body.reverse_tax_minor)
            : null,
        reason,
        actorUid: effectiveActorUid(ctx),
        idempotencyKey: idemKey,
      });

      const out = { ok: true, ...rev };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idemKey,
        'partner_conversions',
        params.id,
        out,
        new Date().toISOString()
      ).run();
      return jsonResponse(out);
    });

    // 7. Monthly Affiliate Statement Reconciliation & ERP Receipt Posting
    router.get('/api/v2/partners/reconciliations', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);
      const reconciliations = await createTenantRepository(env, ctx, businessId)
        .listScoped<PartnerReconciliationRecord>('partner_reconciliations', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { partner_id: partnerId } : undefined,
          orderBy: 'period_ym DESC, created_at DESC',
          limit: 60,
        });
      return jsonResponse({ ok: true, reconciliations });
    });

    router.get('/api/v2/partners/reconciliations/:id', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      requirePermission(ctx, 'reports.view', resolveBranchId(ctx, requestedBranchId));
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const recon = await createTenantRepository(env, ctx, businessId)
        .requireScopedById<PartnerReconciliationRecord>('partner_reconciliations', params.id, {
          branchId: requestedBranchId || undefined,
          notFoundCode: 'RECONCILIATION_NOT_FOUND',
          notFoundMessage: 'Partner reconciliation not found.',
        });

      // Child table has no branch_id; parent ownership and branch are verified first,
      // then child rows are constrained by both tenant and parent ID.
      const linesRes = await env.DB.prepare(
        `SELECT * FROM partner_reconciliation_lines
         WHERE reconciliation_id = ? AND business_id = ?
         ORDER BY created_at ASC
         LIMIT 200`
      )
        .bind(recon.id, businessId)
        .all<PartnerReconciliationLineRecord>();

      return jsonResponse({ ok: true, reconciliation: recon, lines: linesRes.results || [] });
    });

    router.post('/api/v2/partners/:id/reconciliations/import', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const partner = await getPartnerByIdScoped(env.DB, businessId, params.id);
      assertPartnerBranch(partner, branchId);
      const periodYm = cleanText(body.period_ym, 7) || todayIsoDate().slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD_YM', 'period_ym must be YYYY-MM.');
      }
      const statementRef = cleanText(body.statement_ref, 64) || `STMT_${periodYm}`;
      const format = cleanText(body.format, 8)?.toUpperCase() === 'JSON' ? 'JSON' : 'CSV';
      const idemKey = scopePartnerIdempotencyKey(
        `reconciliation:import:${partner.id}:${periodYm}:${statementRef}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      const rawText = typeof body.payload === 'string' ? body.payload : '';

      let parsedStmt;
      try {
        parsedStmt = parsePartnerConversionReport(format, rawText, { maxRows: 150 });
      } catch (err) {
        if (err instanceof PartnerFeedValidationError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }

      const convRes = await env.DB.prepare(
        `SELECT * FROM partner_conversions
         WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND SUBSTR(converted_at, 1, 7) = ?
         ORDER BY converted_at ASC
         LIMIT 200`
      )
        .bind(businessId, partner.id, branchId, periodYm)
        .all<PartnerConversionRecord>();

      const reconId = nextId('prec');
      const nowIso = new Date().toISOString();
      const summary = reconcilePartnerStatement({
        reconciliationId: reconId,
        businessId,
        partnerId: partner.id,
        mazeConversions: convRes.results || [],
        statementLines: parsedStmt.rows,
        nowIso,
      });

      const reconciliation: PartnerReconciliationRecord = {
        id: reconId,
        business_id: businessId,
        branch_id: branchId,
        partner_id: partner.id,
        period_ym: periodYm,
        statement_ref: statementRef,
        status: summary.status,
        maze_conversion_count: summary.maze_conversion_count,
        statement_line_count: summary.statement_line_count,
        matched_count: summary.matched_count,
        unmatched_maze_count: summary.unmatched_maze_count,
        unmatched_partner_count: summary.unmatched_partner_count,
        variance_count: summary.variance_count,
        maze_commission_minor: summary.maze_commission_minor,
        statement_commission_minor: summary.statement_commission_minor,
        variance_minor: summary.variance_minor,
        settled_amount_minor: 0,
        settlement_channel: null,
        settlement_reference: null,
        receipt_journal_id: null,
        adjustment_journal_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO partner_reconciliations (
            id, business_id, branch_id, partner_id, period_ym, statement_ref, status,
            maze_conversion_count, statement_line_count, matched_count, unmatched_maze_count,
            unmatched_partner_count, variance_count, maze_commission_minor,
            statement_commission_minor, variance_minor, settled_amount_minor,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        ).bind(
          reconId,
          businessId,
          branchId,
          partner.id,
          periodYm,
          statementRef,
          summary.status,
          summary.maze_conversion_count,
          summary.statement_line_count,
          summary.matched_count,
          summary.unmatched_maze_count,
          summary.unmatched_partner_count,
          summary.variance_count,
          summary.maze_commission_minor,
          summary.statement_commission_minor,
          summary.variance_minor,
          idemKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        ...summary.lines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO partner_reconciliation_lines (
              id, reconciliation_id, business_id, partner_id, external_order_id, conversion_id,
              maze_commission_minor, statement_commission_minor, variance_minor,
              match_status, partner_status, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            ln.reconciliation_id,
            ln.business_id,
            ln.partner_id,
            ln.external_order_id,
            ln.conversion_id,
            ln.maze_commission_minor,
            ln.statement_commission_minor,
            ln.variance_minor,
            ln.match_status,
            ln.partner_status,
            ln.notes,
            ln.created_at
          )
        ),
      ];

      const out = { ok: true, reconciliation, lines: summary.lines };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'partner_reconciliations', reconId, out, nowIso)
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(out, 201);
    });

    router.post('/api/v2/partners/reconciliations/:id/settle', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const recon = await env.DB.prepare(
        'SELECT * FROM partner_reconciliations WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
      )
        .bind(params.id, businessId, branchId)
        .first<PartnerReconciliationRecord>();
      if (!recon) {
        throw new GuardError(404, 'RECONCILIATION_NOT_FOUND', 'Partner reconciliation not found.');
      }
      const partner = await getPartnerByIdScoped(env.DB, businessId, recon.partner_id);
      assertPartnerBranch(partner, branchId);
      const idemKey = scopePartnerIdempotencyKey(
        `reconciliation:settle:${recon.id}:${partner.id}`,
        branchId,
        rawIdemKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay, 200);
      if (recon.status === 'SETTLED') {
        return jsonResponse({ ok: true, reconciliation: recon, receipt_journal_id: recon.receipt_journal_id });
      }
      const channel = (cleanText(body.settlement_channel, 16) || partner.settlement_channel || 'mpesa') as PartnerSettlementChannel;
      if (!VALID_CHANNELS.has(channel)) {
        throw new GuardError(400, 'INVALID_CHANNEL', 'settlement_channel must be cash, mpesa, or bank.');
      }
      const settlementRef = cleanText(body.settlement_reference, 96) || recon.statement_ref;
      const amountMinor =
        body.amount_minor !== undefined && body.amount_minor !== null
          ? Math.max(0, Math.round(Number(body.amount_minor)))
          : Math.max(0, recon.statement_commission_minor || recon.maze_commission_minor);
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_SETTLEMENT_AMOUNT', 'Settlement amount_minor must be > 0.');
      }

      const nowIso = new Date().toISOString();
      const entryDate = cleanText(body.entry_date, 10) || nowIso.slice(0, 10);
      const coa = await ensurePartnerAffiliateCoa(env.DB, businessId, nowIso);
      const journalData = buildPartnerReceiptJournalData({
        journalId: `j_prcpt_${recon.id}`,
        businessId,
        branchId,
        legalEntityId: resolveLegalEntityId(ctx, branchId),
        partnerCode: partner.partner_code,
        reconciliationId: recon.id,
        periodYm: recon.period_ym,
        settlementChannel: channel,
        settlementReference: settlementRef,
        entryDate,
        amountMinor,
        coa,
        idempotencyKey: `prcpt_${idemKey}`,
        createdBy: effectiveActorUid(ctx),
        createdAt: nowIso,
      });

      const updateStmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE partner_reconciliations
           SET status = 'SETTLED',
               settled_amount_minor = ?,
               settlement_channel = ?,
               settlement_reference = ?,
               receipt_journal_id = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          amountMinor,
          channel,
          settlementRef,
          journalData ? journalData.postingInput.id : null,
          nowIso,
          recon.id,
          businessId,
          branchId
        ),
        env.DB.prepare(
          `UPDATE partner_conversions
           SET status = 'SETTLED',
               receipt_journal_id = ?,
               reconciliation_id = ?,
               settled_at = ?,
               updated_at = ?
           WHERE business_id = ? AND partner_id = ? AND branch_id = ?
             AND id IN (
               SELECT conversion_id FROM partner_reconciliation_lines
               WHERE reconciliation_id = ? AND conversion_id IS NOT NULL
                 AND match_status IN ('MATCHED', 'AMOUNT_VARIANCE')
             )
             AND status IN ('APPROVED', 'PARTIAL_REVERSED')`
        ).bind(
          journalData ? journalData.postingInput.id : null,
          recon.id,
          nowIso,
          nowIso,
          businessId,
          partner.id,
          branchId,
          recon.id
        ),
      ];

      let receiptJournalId: string | null = null;
      if (journalData) {
        receiptJournalId = await postPartnerJournalSafe(env.DB, {
          businessId,
          postingInput: journalData.postingInput,
          idempotencyKey: `prcpt_${idemKey}`,
          extraStatements: updateStmts,
          nowIso,
        });
      } else {
        await runBatches(env.DB, updateStmts);
      }

      const updatedRecon: PartnerReconciliationRecord = {
        ...recon,
        status: 'SETTLED',
        settled_amount_minor: amountMinor,
        settlement_channel: channel,
        settlement_reference: settlementRef,
        receipt_journal_id: receiptJournalId,
        updated_at: nowIso,
      };
      const out = { ok: true, reconciliation: updatedRecon, receipt_journal_id: receiptJournalId };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idemKey,
        'partner_reconciliations',
        recon.id,
        out,
        nowIso
      ).run();

      return jsonResponse(out);
    });

    // 8. Partner Performance Reports
    router.get('/api/v2/partners/reports/performance', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranchId = url.searchParams.get('branch_id');
      const branchId = resolveBranchId(ctx, requestedBranchId);
      requirePermission(ctx, 'reports.view', branchId);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const partnerId = cleanText(url.searchParams.get('partner_id'), 64);
      const nowIso = cleanText(url.searchParams.get('as_of_iso'), 40) || new Date().toISOString();
      const tenantRepo = createTenantRepository(env, ctx, businessId);
      const filters = partnerId ? { partner_id: partnerId } : undefined;

      const [partners, catalogItems, clicks, conversions, cfgRes] = await Promise.all([
        tenantRepo.listScoped<Parameters<typeof hydratePartnerRow>[0]>('partners', {
          branchId: requestedBranchId || undefined,
          filters: partnerId ? { id: partnerId } : undefined,
          orderBy: 'name ASC',
          limit: 100,
        }),
        tenantRepo.listScoped<PartnerCatalogItemRecord>('partner_catalog_items', {
          branchId: requestedBranchId || undefined, filters, limit: 300,
        }),
        tenantRepo.listScoped<PartnerClickRecord>('partner_clicks', {
          branchId: requestedBranchId || undefined, filters, limit: 300,
        }),
        tenantRepo.listScoped<PartnerConversionRecord>('partner_conversions', {
          branchId: requestedBranchId || undefined, filters, limit: 300,
        }),
        loadEffectivePartnerConfig(env.DB, businessId, branchId, nowIso.slice(0, 10)),
      ]);

      const partnerMap = new Map(partners.map((p) => [p.id, p]));
      const relatedCatalogItems = catalogItems.filter((item) =>
        partnerMap.get(item.partner_id)?.branch_id === item.branch_id
      );
      const relatedClicks = clicks.filter((click) =>
        partnerMap.get(click.partner_id)?.branch_id === click.branch_id
      );
      const relatedConversions = conversions.filter((conversion) =>
        partnerMap.get(conversion.partner_id)?.branch_id === conversion.branch_id
      );

      const report = aggregatePartnerPerformance({
        partners: partners.map(hydratePartnerRow),
        catalogItems: relatedCatalogItems,
        clicks: relatedClicks,
        conversions: relatedConversions,
        config: cfgRes.config,
        nowIso,
      });

      return jsonResponse({ ok: true, as_of_iso: nowIso, report });
    });
  },
};
