import {
  buildSponsoredPlacementsFromInput,
  buildSubstitutionSuggestions,
  kesToMinor,
  normalizeMatchKey,
  optimizeBasketV2,
  resolveEffectivePriceIntelligenceConfig,
  scoreMarketOffer,
  sortOffersOrganically,
  summarizePriceHistory,
} from '../../../src/shared/priceIntelligence/engine.ts';
import type {
  AvailabilityStatus,
  BasketDemandItemV2,
  CanonicalSubstituteRecord,
  OfferListingType,
  PriceAlertChannel,
  PriceAlertDeliveryRecord,
  PriceAlertRecord,
  PriceAlertStatus,
  PriceAlertType,
  PriceIntelligenceRuleKey,
  PriceIntelligenceRuleRecord,
  PriceObservationRecord,
  PriceSourceKind,
  RawMarketOfferInput,
  SubstitutionRelationType,
} from '../../../src/shared/priceIntelligence/types.ts';
import type { SponsoredAd, TransportMode } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  requirePlatformAdmin,
  requireSessionIdentity,
  resolveConsolidatedOrBranchScope,
  type SessionIdentity,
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
} from '../_shared/operationsCommon.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';
import {
  loadActivePriceIntelligenceRules,
  runPriceAlertEvaluation,
} from './alertJob.ts';

async function scopePriceIntelligenceIdempotencyKey(
  rawKey: string,
  scopeId: string,
  branchScope: string,
  operation: string,
  resourceId = ''
): Promise<string> {
  const payload = `${scopeId}:${branchScope}:${operation}:${resourceId}:${rawKey}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const VALID_RULE_KEYS = new Set<PriceIntelligenceRuleKey>([
  'FRESHNESS_LIVE_MAX_HOURS',
  'FRESHNESS_FRESH_MAX_HOURS',
  'FRESHNESS_AGING_MAX_HOURS',
  'FRESHNESS_STALE_CUTOFF_HOURS',
  'FRESHNESS_AGING_PENALTY_BPS',
  'FRESHNESS_STALE_PENALTY_BPS',
  'FRESHNESS_EXPIRED_PENALTY_BPS',
  'MIN_SPLIT_NET_SAVINGS_MINOR',
  'EXTRA_STOP_TIME_OVERHEAD_MINOR',
  'ALERT_COOLDOWN_MINUTES',
  'ALERT_MIN_DROP_BPS',
]);

const VALID_RULE_UNITS = new Set(['hours', 'minutes', 'bps', 'minor']);
const VALID_AVAILABILITY = new Set<AvailabilityStatus>([
  'IN_STOCK',
  'LOW_STOCK',
  'OUT_OF_STOCK',
  'PARTNER_REPORTED',
  'EXTERNAL_UNCONTROLLED',
]);
const VALID_LISTING_TYPES = new Set<OfferListingType>([
  'direct_vendor',
  'partner',
  'affiliate',
  'crowd_verified',
  'catalog_ref',
]);
const VALID_SOURCE_KINDS = new Set<PriceSourceKind>([
  'POS_SYNC',
  'LISTING_UPDATE',
  'PARTNER_FEED',
  'AFFILIATE_SYNC',
  'CROWD_VERIFIED',
  'ADMIN_SEED',
]);
const VALID_ALERT_TYPES = new Set<PriceAlertType>([
  'TARGET_PRICE',
  'PRICE_DROP',
  'BACK_IN_STOCK',
]);
const VALID_ALERT_CHANNELS = new Set<PriceAlertChannel>(['in_app', 'email', 'sms']);
const VALID_ALERT_STATUSES = new Set<PriceAlertStatus>([
  'ACTIVE',
  'PAUSED',
  'TRIGGERED_ONCE',
  'ARCHIVED',
]);
const VALID_RELATION_TYPES = new Set<SubstitutionRelationType>([
  'ALTERNATIVE_BRAND',
  'PACK_SIZE_EQUIVALENT',
  'CATEGORY_EQUIVALENT',
  'GENERIC_EQUIVALENT',
]);

async function requireSessionUser(request: Request, env: Env): Promise<SessionIdentity> {
  return requireSessionIdentity(request, env);
}

interface NetworkOfferDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  listing_type: OfferListingType;
  seller_description: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  price_minor: number;
  promo_price_minor: number | null;
  platform_controlled_stock: number;
  reported_available_qty: number | null;
  external_offer_url: string | null;
  is_sponsored: number | null;
  last_price_verified_at: string | null;
  updated_at: string;
  standard_name?: string | null;
  brand?: string | null;
  unit_of_measure?: string | null;
  category?: string | null;
}

interface VendorListingDbRow {
  id: string;
  vendor_uid: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  product: string;
  brand: string | null;
  category: string | null;
  unit: string | null;
  price: number;
  units_remaining: number;
  updated: string;
  listing_type: string | null;
  canonical_id: string | null;
  canonical_key: string | null;
  affiliate_url: string | null;
  platform_controlled_stock: number | null;
  is_sponsored: number | null;
  last_price_verified_at: string | null;
}

interface AdDbRow {
  id: string;
  owner_uid: string;
  owner_username: string | null;
  shop_name: string;
  county: string | null;
  town: string | null;
  title: string;
  description: string;
  link_url: string | null;
  image_url: string | null;
  media_type: string | null;
  video_url: string | null;
  status: string;
  active: number;
  promo_price_kes: number | null;
  original_price_kes: number | null;
  valid_until: string | null;
  department: string | null;
  promo_badge: string | null;
  updated: string;
}

function mapNetworkRowToRawOffer(r: NetworkOfferDbRow): RawMarketOfferInput {
  return {
    id: r.id,
    canonical_id: r.canonical_id,
    product_name: r.standard_name || r.seller_description,
    brand: r.brand || null,
    unit: r.unit_of_measure || 'unit',
    category: r.category || null,
    business_id: r.business_id,
    branch_id: r.branch_id || 'main',
    shop_name: r.shop_name,
    county: r.county,
    town: r.town,
    listing_type: r.listing_type || 'direct_vendor',
    price_minor: Math.max(0, Math.trunc(Number(r.price_minor || 0))),
    promo_price_minor:
      r.promo_price_minor !== null && r.promo_price_minor !== undefined
        ? Math.max(0, Math.trunc(Number(r.promo_price_minor)))
        : null,
    reported_available_qty:
      r.reported_available_qty !== null && r.reported_available_qty !== undefined
        ? Number(r.reported_available_qty)
        : null,
    platform_controlled_stock: Boolean(r.platform_controlled_stock),
    last_updated_at: r.last_price_verified_at || r.updated_at,
    is_sponsored: Boolean(r.is_sponsored),
    external_offer_url: r.external_offer_url,
  };
}

function mapVendorRowToRawOffer(v: VendorListingDbRow): RawMarketOfferInput {
  const canonId =
    v.canonical_id ||
    v.canonical_key ||
    normalizeMatchKey(`${v.product} ${v.unit || ''}`) ||
    v.id;
  return {
    id: v.id,
    canonical_id: canonId,
    product_name: v.product,
    brand: v.brand,
    unit: v.unit || 'unit',
    category: v.category,
    business_id: v.vendor_uid,
    branch_id: 'main',
    shop_name: v.shop_name,
    county: v.county,
    town: v.town,
    listing_type:
      v.listing_type === 'partner' || v.listing_type === 'affiliate'
        ? v.listing_type
        : 'direct_vendor',
    price_minor: kesToMinor(Number(v.price || 0)),
    promo_price_minor: null,
    reported_available_qty: Number(v.units_remaining ?? 0),
    platform_controlled_stock: v.platform_controlled_stock !== 0,
    last_updated_at: v.last_price_verified_at || v.updated,
    is_sponsored: Boolean(v.is_sponsored),
    external_offer_url: v.affiliate_url,
  };
}

async function loadLiveAds(db: Env['DB']): Promise<SponsoredAd[]> {
  const res = await db
    .prepare(
      `SELECT id, owner_uid, owner_username, shop_name, county, town,
              title, description, link_url, image_url, media_type, video_url, status, active,
              promo_price_kes, original_price_kes, valid_until, department,
              promo_badge, updated
       FROM ads
       WHERE active = 1 AND status = 'active'
       ORDER BY updated DESC
       LIMIT 12`
    )
    .all<AdDbRow>()
    .catch(() => ({ results: [] as AdDbRow[] }));

  return (res.results || []).map((a) => ({
    id: a.id,
    owner_uid: a.owner_uid,
    owner_username: a.owner_username || undefined,
    shop_name: a.shop_name,
    county: a.county || undefined,
    town: a.town || undefined,
    title: a.title,
    description: a.description,
    sponsor: a.shop_name,
    link_url: a.link_url || '',
    image_url: a.image_url || '',
    media_type: a.media_type === 'video' && a.video_url ? 'video' : 'image',
    video_url: a.media_type === 'video' ? a.video_url || undefined : undefined,
    active: Boolean(a.active),
    status: a.status as SponsoredAd['status'],
    promo_price_kes: a.promo_price_kes ?? undefined,
    original_price_kes: a.original_price_kes ?? undefined,
    valid_until: a.valid_until || undefined,
    department: a.department || undefined,
    promo_badge: a.promo_badge || undefined,
    updated: a.updated,
  }));
}

async function loadBoundedMarketOffers(
  db: Env['DB'],
  opts: { canonicalId?: string | null; query?: string | null; county?: string | null } = {}
): Promise<RawMarketOfferInput[]> {
  const likeTerm = opts.query ? `%${opts.query.trim().slice(0, 64)}%` : null;

  let netSql = `SELECT l.id, l.business_id, l.branch_id, l.canonical_id, l.listing_type,
                       l.seller_description, l.shop_name, l.county, l.town,
                       l.price_minor, l.promo_price_minor, l.platform_controlled_stock,
                       l.reported_available_qty, l.external_offer_url,
                       COALESCE(l.is_sponsored, 0) AS is_sponsored,
                       l.last_price_verified_at, l.updated_at,
                       c.standard_name, c.brand, c.unit_of_measure, c.category
                FROM commerce_network_listings l
                LEFT JOIN canonical_catalog c ON c.id = l.canonical_id
                WHERE l.status = 'ACTIVE'`;
  const netBinds: unknown[] = [];
  if (opts.canonicalId) {
    netSql += ' AND l.canonical_id = ?';
    netBinds.push(opts.canonicalId);
  } else if (likeTerm) {
    netSql += ' AND (l.seller_description LIKE ? OR c.standard_name LIKE ?)';
    netBinds.push(likeTerm, likeTerm);
  }
  if (opts.county) {
    netSql += ' AND LOWER(COALESCE(l.county, \'\')) = LOWER(?)';
    netBinds.push(opts.county);
  }
  netSql += ' ORDER BY l.price_minor ASC LIMIT 120';

  let venSql = `SELECT id, vendor_uid, shop_name, county, town, product, brand, category, unit,
                       price, units_remaining, updated,
                       COALESCE(listing_type, 'direct_vendor') AS listing_type,
                       canonical_id, canonical_key, affiliate_url,
                       COALESCE(platform_controlled_stock, 1) AS platform_controlled_stock,
                       COALESCE(is_sponsored, 0) AS is_sponsored,
                       last_price_verified_at
                FROM vendor_listings
                WHERE 1=1`;
  const venBinds: unknown[] = [];
  if (opts.canonicalId) {
    venSql += ' AND (canonical_id = ? OR canonical_key = ?)';
    venBinds.push(opts.canonicalId, opts.canonicalId);
  } else if (likeTerm) {
    venSql += ' AND (product LIKE ? OR COALESCE(brand, \'\') LIKE ?)';
    venBinds.push(likeTerm, likeTerm);
  }
  if (opts.county) {
    venSql += ' AND LOWER(COALESCE(county, \'\')) = LOWER(?)';
    venBinds.push(opts.county);
  }
  venSql += ' ORDER BY price ASC LIMIT 120';

  const [netRes, venRes] = await Promise.all([
    db
      .prepare(netSql)
      .bind(...netBinds)
      .all<NetworkOfferDbRow>()
      .catch(() => ({ results: [] as NetworkOfferDbRow[] })),
    db
      .prepare(venSql)
      .bind(...venBinds)
      .all<VendorListingDbRow>()
      .catch(() => ({ results: [] as VendorListingDbRow[] })),
  ]);

  const combined: RawMarketOfferInput[] = [
    ...(netRes.results || []).map(mapNetworkRowToRawOffer),
    ...(venRes.results || []).map(mapVendorRowToRawOffer),
  ];
  return combined;
}

async function loadActiveSubstitutes(
  db: Env['DB'],
  canonicalId?: string | null
): Promise<CanonicalSubstituteRecord[]> {
  if (canonicalId) {
    const res = await db
      .prepare(
        `SELECT s.*, c.standard_name AS substitute_standard_name, c.brand AS substitute_brand, c.unit_of_measure AS substitute_unit
         FROM canonical_product_substitutes s
         LEFT JOIN canonical_catalog c ON c.id = CASE
           WHEN s.canonical_id = ? THEN s.substitute_canonical_id
           ELSE s.canonical_id
         END
         WHERE s.active = 1
           AND (s.canonical_id = ? OR (s.bidirectional = 1 AND s.substitute_canonical_id = ?))
         ORDER BY s.similarity_bps DESC
         LIMIT 40`
      )
      .bind(canonicalId, canonicalId, canonicalId)
      .all<CanonicalSubstituteRecord>()
      .catch(() => ({ results: [] as CanonicalSubstituteRecord[] }));
    return res.results || [];
  }

  const res = await db
    .prepare(
      `SELECT s.*, c.standard_name AS substitute_standard_name, c.brand AS substitute_brand, c.unit_of_measure AS substitute_unit
       FROM canonical_product_substitutes s
       LEFT JOIN canonical_catalog c ON c.id = s.substitute_canonical_id
       WHERE s.active = 1
       ORDER BY s.similarity_bps DESC
       LIMIT 100`
    )
    .all<CanonicalSubstituteRecord>()
    .catch(() => ({ results: [] as CanonicalSubstituteRecord[] }));
  return res.results || [];
}

export const priceIntelligenceModule: WorkerModule = {
  name: 'price_intelligence',
  register(router) {
    // 1. Effective-dated Rules (Read)
    router.get('/api/v2/price-intelligence/rules', async ({ env, url }) => {
      const businessId = cleanText(url.searchParams.get('business_id'), 96) || '*';
      const branchId = cleanText(url.searchParams.get('branch_id'), 48) || '*';
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      const rows = await loadActivePriceIntelligenceRules(env.DB, businessId);
      const config = resolveEffectivePriceIntelligenceConfig(rows, {
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
      });
      return jsonResponse({ ok: true, as_of_date: asOfDate, config, rules: rows });
    });

    // 2. Effective-dated Rules (Upsert - admin or business manager)
    router.post('/api/v2/price-intelligence/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const requestedBiz = cleanText(body.business_id, 96);
      const businessId =
        requestedBiz === '*' && ctx.is_platform_admin
          ? '*'
          : resolveBusinessId(ctx, requestedBiz);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      const branchId =
        businessId === '*' || branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const ruleKey = String(body.rule_key || '').trim() as PriceIntelligenceRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported price rule_key '${ruleKey}'.`);
      }

      const valueInt = Math.trunc(Number(body.value_int));
      if (!Number.isFinite(valueInt) || valueInt < 0) {
        throw new GuardError(400, 'INVALID_VALUE_INT', 'value_int must be a non-negative integer.');
      }

      const unit = String(body.unit || '').trim();
      if (!VALID_RULE_UNITS.has(unit)) {
        throw new GuardError(400, 'INVALID_UNIT', 'unit must be hours, minutes, bps, or minor.');
      }

      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      if (effectiveTo && effectiveTo < effectiveFrom) {
        throw new GuardError(400, 'INVALID_EFFECTIVE_WINDOW', 'effective_to cannot precede effective_from.');
      }
      const idempotencyKey = await scopePriceIntelligenceIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'rules:upsert', `${ruleKey}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const notes = cleanText(body.notes, 240);
      const nowIso = new Date().toISOString();
      const id = nextId('pir');

      const result = {
        ok: true,
        rule: {
          id,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          unit,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verStatus,
          active,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO price_intelligence_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, notes,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            unit = excluded.unit,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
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
          active,
          notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'price_intelligence_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 3. Canonical Product Price History + Freshness-Scored Organic Offers + Substitutes + Sponsored Placements
    router.get('/api/v2/price-intelligence/history', async ({ env, url }) => {
      const canonicalId = cleanText(url.searchParams.get('canonical_id'), 96);
      const query = cleanText(url.searchParams.get('q'), 80);
      const county = cleanText(url.searchParams.get('county'), 64);
      const asOfIso = cleanText(url.searchParams.get('as_of'), 32) || new Date().toISOString();
      const sortRaw = url.searchParams.get('sort');
      const sortMode: 'freshness_adjusted_price' | 'raw_price' | 'freshest' =
        sortRaw === 'raw_price' || sortRaw === 'freshest' ? sortRaw : 'freshness_adjusted_price';

      if (!canonicalId && !query) {
        throw new GuardError(
          400,
          'MISSING_QUERY',
          'Provide canonical_id or q to query price history.'
        );
      }

      const [rulesRows, canonicalRow, historyRes, rawOffers, dbSubstitutes, liveAds] =
        await Promise.all([
          loadActivePriceIntelligenceRules(env.DB, '*'),
          canonicalId
            ? env.DB.prepare(
                `SELECT id, COALESCE(standard_name, name) AS standard_name, category, unit_of_measure, unit, COALESCE(ref_price_minor, 0) AS ref_price_minor
                 FROM canonical_catalog WHERE id = ? LIMIT 1`
              )
                .bind(canonicalId)
                .first<{
                  id: string;
                  standard_name: string;
                  category: string;
                  unit_of_measure: string | null;
                  unit: string;
                  ref_price_minor: number;
                }>()
                .catch(() => null)
            : Promise.resolve(null),
          canonicalId
            ? env.DB.prepare(
                `SELECT * FROM canonical_price_history
                 WHERE canonical_id = ?
                 ORDER BY observed_at DESC
                 LIMIT 120`
              )
                .bind(canonicalId)
                .all<PriceObservationRecord>()
                .catch(() => ({ results: [] as PriceObservationRecord[] }))
            : Promise.resolve({ results: [] as PriceObservationRecord[] }),
          loadBoundedMarketOffers(env.DB, { canonicalId, query, county }),
          loadActiveSubstitutes(env.DB, canonicalId),
          loadLiveAds(env.DB),
        ]);

      const config = resolveEffectivePriceIntelligenceConfig(rulesRows, {
        as_of_date: asOfIso.slice(0, 10),
      });

      const resolvedCanonId =
        canonicalId || rawOffers[0]?.canonical_id || normalizeMatchKey(query || '') || 'unknown';
      const scoredOffers = sortOffersOrganically(
        rawOffers.map((r) => scoreMarketOffer(r, config, asOfIso)),
        sortMode
      );

      // Load broader offers only if needed for substitute lookup
      let candidateSubOffers = scoredOffers;
      if (dbSubstitutes.length > 0) {
        const subCanonIds = dbSubstitutes
          .map((s) =>
            s.canonical_id === resolvedCanonId ? s.substitute_canonical_id : s.canonical_id
          )
          .slice(0, 15);
        if (subCanonIds.length > 0) {
          const ph = subCanonIds.map(() => '?').join(', ');
          const [netSubRes, venSubRes] = await Promise.all([
            env.DB.prepare(
              `SELECT l.id, l.business_id, l.branch_id, l.canonical_id, l.listing_type,
                      l.seller_description, l.shop_name, l.county, l.town,
                      l.price_minor, l.promo_price_minor, l.platform_controlled_stock,
                      l.reported_available_qty, l.external_offer_url,
                      COALESCE(l.is_sponsored, 0) AS is_sponsored,
                      l.last_price_verified_at, l.updated_at,
                      c.standard_name, c.brand, c.unit_of_measure, c.category
               FROM commerce_network_listings l
               LEFT JOIN canonical_catalog c ON c.id = l.canonical_id
               WHERE l.status = 'ACTIVE' AND l.canonical_id IN (${ph})
               ORDER BY l.price_minor ASC
               LIMIT 60`
            )
              .bind(...subCanonIds)
              .all<NetworkOfferDbRow>()
              .catch(() => ({ results: [] as NetworkOfferDbRow[] })),
            env.DB.prepare(
              `SELECT id, vendor_uid, shop_name, county, town, product, brand, category, unit,
                      price, units_remaining, updated,
                      COALESCE(listing_type, 'direct_vendor') AS listing_type,
                      canonical_id, canonical_key, affiliate_url,
                      COALESCE(platform_controlled_stock, 1) AS platform_controlled_stock,
                      COALESCE(is_sponsored, 0) AS is_sponsored,
                      last_price_verified_at
               FROM vendor_listings
               WHERE canonical_id IN (${ph}) OR canonical_key IN (${ph})
               ORDER BY price ASC
               LIMIT 60`
            )
              .bind(...subCanonIds, ...subCanonIds)
              .all<VendorListingDbRow>()
              .catch(() => ({ results: [] as VendorListingDbRow[] })),
          ]);
          const extraScored = [
            ...(netSubRes.results || []).map(mapNetworkRowToRawOffer),
            ...(venSubRes.results || []).map(mapVendorRowToRawOffer),
          ].map((r) => scoreMarketOffer(r, config, asOfIso));
          candidateSubOffers = [...scoredOffers, ...extraScored];
        }
      }

      const historySummary = summarizePriceHistory(
        resolvedCanonId,
        (historyRes.results || []).map((o) => ({
          ...o,
          is_sponsored: Boolean(o.is_sponsored),
        }))
      );

      const bestOrganic = scoredOffers.find((o) => o.availability_status !== 'OUT_OF_STOCK');
      const refPriceMinor =
        bestOrganic?.effective_price_minor ||
        (canonicalRow?.ref_price_minor ? Math.trunc(Number(canonicalRow.ref_price_minor)) : null);

      const substitutes = buildSubstitutionSuggestions({
        canonical_id: resolvedCanonId,
        target_name:
          canonicalRow?.standard_name || scoredOffers[0]?.product_name || query || resolvedCanonId,
        target_category: canonicalRow?.category || scoredOffers[0]?.category || null,
        target_unit: canonicalRow?.unit_of_measure || canonicalRow?.unit || null,
        reference_price_minor: refPriceMinor,
        db_substitutes: dbSubstitutes,
        candidate_offers: candidateSubOffers,
        as_of_date: asOfIso.slice(0, 10),
        limit: 5,
      });

      const sponsoredPlacements = buildSponsoredPlacementsFromInput({
        ads: liveAds,
        sponsoredOffers: scoredOffers.filter((o) => o.is_sponsored),
      });

      return jsonResponse({
        ok: true,
        canonical_id: resolvedCanonId,
        product_name:
          canonicalRow?.standard_name || scoredOffers[0]?.product_name || query || resolvedCanonId,
        as_of_iso: asOfIso,
        config,
        history: historySummary,
        offers: scoredOffers,
        substitutes,
        sponsored_placements: sponsoredPlacements,
        organic_ranking_guarantee:
          'Offers are ranked strictly by availability, freshness-adjusted minor-unit price, and verification timestamp. Sponsored placements never alter organic ordering.',
      });
    });

    // 4. Record Price Observation (Seller / Business POS or Listing update; triggers price_alert_eval job)
    router.post('/api/v2/price-intelligence/observations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const actorScope = resolveConsolidatedOrBranchScope(ctx, null);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const canonicalId = cleanText(body.canonical_id, 96);
      const shopName = cleanText(body.shop_name, 120) || ctx.username;
      if (!canonicalId) {
        throw new GuardError(400, 'MISSING_CANONICAL_ID', 'canonical_id is required.');
      }
      const canonical = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
        .bind(canonicalId)
        .first<{ id: string }>();
      if (!canonical) throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');

      const listingId = cleanText(body.listing_id, 96);
      if (listingId) {
        const [networkListing, legacyListing] = await Promise.all([
          env.DB.prepare(
            `SELECT business_id, branch_id, canonical_id FROM commerce_network_listings
             WHERE id = ? AND business_id = ? LIMIT 1`
          ).bind(listingId, businessId).first<{ business_id: string; branch_id: string; canonical_id: string }>(),
          env.DB.prepare(
            `SELECT id FROM vendor_listings WHERE id = ? AND vendor_uid = ? LIMIT 1`
          ).bind(listingId, businessId).first<{ id: string }>(),
        ]);
        if (!networkListing && !legacyListing) {
          throw new GuardError(404, 'LISTING_NOT_FOUND', 'Listing does not exist for this business.');
        }
        if (networkListing && networkListing.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Listing belongs to another branch.');
        }
        if (networkListing && networkListing.canonical_id !== canonicalId) {
          throw new GuardError(400, 'LISTING_CANONICAL_MISMATCH', 'Observation canonical_id does not match the listing.');
        }
        if (legacyListing && actorScope !== '__consolidated__') {
          throw new GuardError(403, 'FORBIDDEN', 'Legacy business-wide listings can only be updated by an unscoped business owner.');
        }
      }

      const idempotencyKey = await scopePriceIntelligenceIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'observations:create', listingId || canonicalId
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const priceMinor = Math.trunc(Number(body.price_minor));
      if (!Number.isFinite(priceMinor) || priceMinor < 0) {
        throw new GuardError(400, 'INVALID_PRICE_MINOR', 'price_minor must be a non-negative integer.');
      }

      const promoPriceMinor =
        body.promo_price_minor !== null && body.promo_price_minor !== undefined
          ? Math.trunc(Number(body.promo_price_minor))
          : null;
      if (promoPriceMinor !== null && (!Number.isFinite(promoPriceMinor) || promoPriceMinor < 0)) {
        throw new GuardError(400, 'INVALID_PROMO_MINOR', 'promo_price_minor must be a non-negative integer.');
      }

      const effectiveMinor =
        promoPriceMinor !== null && promoPriceMinor > 0 && (priceMinor === 0 || promoPriceMinor < priceMinor)
          ? promoPriceMinor
          : priceMinor;

      const listingTypeRaw = String(body.listing_type || 'direct_vendor').trim() as OfferListingType;
      const listingType: OfferListingType = VALID_LISTING_TYPES.has(listingTypeRaw)
        ? listingTypeRaw
        : 'direct_vendor';
      const availabilityRaw = String(body.availability_status || 'IN_STOCK').trim() as AvailabilityStatus;
      const availabilityStatus: AvailabilityStatus = VALID_AVAILABILITY.has(availabilityRaw)
        ? availabilityRaw
        : 'IN_STOCK';
      const sourceRaw = String(body.source_kind || 'LISTING_UPDATE').trim() as PriceSourceKind;
      const sourceKind: PriceSourceKind = VALID_SOURCE_KINDS.has(sourceRaw)
        ? sourceRaw
        : 'LISTING_UPDATE';

      const county = cleanText(body.county, 64);
      const town = cleanText(body.town, 64);
      const reportedQty =
        body.reported_available_qty !== null && body.reported_available_qty !== undefined
          ? Number(body.reported_available_qty)
          : null;
      const isSponsored = body.is_sponsored === true || body.is_sponsored === 1 ? 1 : 0;
      const nowIso = new Date().toISOString();
      const observedAt = cleanText(body.observed_at, 40) || nowIso;
      const id = nextId('obs');

      const stmts = [
        env.DB.prepare(
          `INSERT INTO canonical_price_history (
            id, canonical_id, business_id, branch_id, listing_id, listing_type,
            shop_name, county, town, currency, price_minor, promo_price_minor,
            effective_price_minor, availability_status, reported_available_qty,
            is_sponsored, source_kind, observed_at, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'KES', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          canonicalId,
          businessId,
          branchId,
          listingId,
          listingType,
          shopName,
          county,
          town,
          priceMinor,
          promoPriceMinor,
          effectiveMinor,
          availabilityStatus,
          reportedQty,
          isSponsored,
          sourceKind,
          observedAt,
          idempotencyKey,
          effectiveActorUid(ctx),
          nowIso
        ),
      ];

      if (listingId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE commerce_network_listings
             SET price_minor = ?,
                 promo_price_minor = ?,
                 reported_available_qty = COALESCE(?, reported_available_qty),
                 last_price_verified_at = ?,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(priceMinor, promoPriceMinor, reportedQty, observedAt, nowIso, listingId, businessId, branchId)
        );
        stmts.push(
          env.DB.prepare(
            `UPDATE vendor_listings
             SET price = ?,
                 units_remaining = COALESCE(?, units_remaining),
                 last_price_verified_at = ?,
                 updated = ?
             WHERE id = ? AND vendor_uid = ?`
          ).bind(
            Math.round(effectiveMinor) / 100,
            reportedQty,
            observedAt,
            nowIso,
            listingId,
            businessId
          )
        );
      }

      const resultPayload = {
        ok: true,
        observation: {
          id,
          canonical_id: canonicalId,
          business_id: businessId,
          branch_id: branchId,
          listing_id: listingId,
          price_minor: priceMinor,
          promo_price_minor: promoPriceMinor,
          effective_price_minor: effectiveMinor,
          availability_status: availabilityStatus,
          observed_at: observedAt,
        },
        alert_eval_job_id: null as string | null,
      };

      // Enqueue background price alert evaluation job for this canonical product
      const bus = new D1JobBus(env.DB);
      const evalJob = await bus.enqueue({
        business_id: businessId,
        branch_id: branchId,
        type: 'price_alert_eval',
        payload: {
          canonical_id: canonicalId,
          observation_id: id,
          observed_at: observedAt,
        },
        idempotency_key: `obs_eval:${businessId}:${idempotencyKey}`,
      });
      resultPayload.alert_eval_job_id = evalJob.job.id;

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'canonical_price_history',
          id,
          resultPayload,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(resultPayload, 201);
    });

    // 5. Substitutes Lookup
    router.get('/api/v2/price-intelligence/substitutes', async ({ env, url }) => {
      const canonicalId = cleanText(url.searchParams.get('canonical_id'), 96);
      const query = cleanText(url.searchParams.get('q'), 80);
      const refPriceRaw = Number(url.searchParams.get('reference_price_minor') || 0);
      const asOfIso = cleanText(url.searchParams.get('as_of'), 32) || new Date().toISOString();

      if (!canonicalId && !query) {
        throw new GuardError(400, 'MISSING_QUERY', 'canonical_id or q is required.');
      }

      const [rulesRows, dbSubstitutes, rawOffers] = await Promise.all([
        loadActivePriceIntelligenceRules(env.DB, '*'),
        loadActiveSubstitutes(env.DB, canonicalId),
        loadBoundedMarketOffers(env.DB, { query }),
      ]);

      const config = resolveEffectivePriceIntelligenceConfig(rulesRows, {
        as_of_date: asOfIso.slice(0, 10),
      });
      const scored = rawOffers.map((r) => scoreMarketOffer(r, config, asOfIso));
      const suggestions = buildSubstitutionSuggestions({
        canonical_id: canonicalId || normalizeMatchKey(query || ''),
        target_name: query || canonicalId || '',
        reference_price_minor: refPriceRaw > 0 ? Math.trunc(refPriceRaw) : null,
        db_substitutes: dbSubstitutes,
        candidate_offers: scored,
        as_of_date: asOfIso.slice(0, 10),
        limit: 8,
      });

      return jsonResponse({ ok: true, canonical_id: canonicalId, substitutes: suggestions });
    });

    // 6. Create/Update Curated Substitute Mapping (Business/Admin)
    router.post('/api/v2/price-intelligence/substitutes', async ({ request, env }) => {
      const admin = await requirePlatformAdmin(request, env);
      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const canonicalId = cleanText(body.canonical_id, 96);
      const subCanonicalId = cleanText(body.substitute_canonical_id, 96);
      if (!canonicalId || !subCanonicalId || canonicalId === subCanonicalId) {
        throw new GuardError(
          400,
          'INVALID_SUBSTITUTE_PAIR',
          'Distinct canonical_id and substitute_canonical_id are required.'
        );
      }
      const [canonical, substitute] = await Promise.all([
        env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1').bind(canonicalId).first<{ id: string }>(),
        env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1').bind(subCanonicalId).first<{ id: string }>(),
      ]);
      if (!canonical || !substitute) {
        throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Both canonical products must exist.');
      }

      const relationRaw = String(body.relation_type || 'ALTERNATIVE_BRAND').trim() as SubstitutionRelationType;
      const relationType: SubstitutionRelationType = VALID_RELATION_TYPES.has(relationRaw)
        ? relationRaw
        : 'ALTERNATIVE_BRAND';
      const convMilli = Math.max(1, Math.trunc(Number(body.unit_conversion_factor_milli || 1000)));
      const similarityBps = Math.max(
        0,
        Math.min(10000, Math.trunc(Number(body.similarity_bps ?? 8500)))
      );
      const bidirectional = body.bidirectional === false || body.bidirectional === 0 ? 0 : 1;
      const reason = cleanText(body.reason, 200);
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      if (effectiveTo && effectiveTo < effectiveFrom) {
        throw new GuardError(400, 'INVALID_EFFECTIVE_WINDOW', 'effective_to cannot precede effective_from.');
      }
      const idempotencyKey = await scopePriceIntelligenceIdempotencyKey(
        rawIdempotencyKey,
        admin.uid,
        '__platform__',
        'substitutes:upsert',
        `${canonicalId}:${subCanonicalId}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, admin.uid, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = nextId('csub');

      const result = {
        ok: true,
        substitute: {
          id,
          canonical_id: canonicalId,
          substitute_canonical_id: subCanonicalId,
          relation_type: relationType,
          unit_conversion_factor_milli: convMilli,
          similarity_bps: similarityBps,
          bidirectional: Boolean(bidirectional),
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verStatus,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_product_substitutes (
            id, canonical_id, substitute_canonical_id, relation_type,
            unit_conversion_factor_milli, similarity_bps, bidirectional, reason,
            effective_from, effective_to, verification_status, active,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(canonical_id, substitute_canonical_id, effective_from) DO UPDATE SET
            relation_type = excluded.relation_type,
            unit_conversion_factor_milli = excluded.unit_conversion_factor_milli,
            similarity_bps = excluded.similarity_bps,
            bidirectional = excluded.bidirectional,
            reason = excluded.reason,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = 1,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          canonicalId,
          subCanonicalId,
          relationType,
          convMilli,
          similarityBps,
          bidirectional,
          reason,
          effectiveFrom,
          effectiveTo,
          verStatus,
          admin.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          admin.uid,
          idempotencyKey,
          'canonical_product_substitutes',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 7. Consumer/User Price Alerts + Job-Delivered Notifications
    router.get('/api/v2/price-intelligence/alerts', async ({ request, env }) => {
      const user = await requireSessionUser(request, env);
      const [alertsRes, deliveriesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM price_alerts
           WHERE owner_uid = ? AND status != 'ARCHIVED'
           ORDER BY updated_at DESC
           LIMIT 60`
        )
          .bind(user.uid)
          .all<PriceAlertRecord>()
          .catch(() => ({ results: [] as PriceAlertRecord[] })),
        env.DB.prepare(
          `SELECT * FROM price_alert_deliveries
           WHERE owner_uid = ?
           ORDER BY created_at DESC
           LIMIT 60`
        )
          .bind(user.uid)
          .all<PriceAlertDeliveryRecord>()
          .catch(() => ({ results: [] as PriceAlertDeliveryRecord[] })),
      ]);

      const deliveries = deliveriesRes.results || [];
      const unreadCount = deliveries.filter((d) => !d.read_at).length;

      return jsonResponse({
        ok: true,
        alerts: alertsRes.results || [],
        deliveries,
        unread_count: unreadCount,
      });
    });

    router.post('/api/v2/price-intelligence/alerts', async ({ request, env }) => {
      const user = await requireSessionUser(request, env);
      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idemBiz = `usr_${user.uid}`;

      const canonicalId = cleanText(body.canonical_id, 96);
      const productName = cleanText(body.product_name_snapshot || body.product_name, 140);
      if (!canonicalId || !productName) {
        throw new GuardError(
          400,
          'MISSING_FIELDS',
          'canonical_id and product_name_snapshot are required.'
        );
      }
      const canonical = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
        .bind(canonicalId)
        .first<{ id: string }>();
      if (!canonical) throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');

      const alertTypeRaw = String(body.alert_type || 'TARGET_PRICE').trim() as PriceAlertType;
      const alertType: PriceAlertType = VALID_ALERT_TYPES.has(alertTypeRaw)
        ? alertTypeRaw
        : 'TARGET_PRICE';
      const targetPriceMinor =
        body.target_price_minor !== null && body.target_price_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.target_price_minor)))
          : null;
      if (alertType === 'TARGET_PRICE' && (!targetPriceMinor || targetPriceMinor <= 0)) {
        throw new GuardError(
          400,
          'INVALID_TARGET_PRICE',
          'target_price_minor (> 0) is required for TARGET_PRICE alerts.'
        );
      }

      const minDropBps =
        body.min_drop_bps !== null && body.min_drop_bps !== undefined
          ? Math.max(10, Math.min(10000, Math.trunc(Number(body.min_drop_bps))))
          : null;
      const baselinePriceMinor =
        body.baseline_price_minor !== null && body.baseline_price_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.baseline_price_minor)))
          : null;
      const county = cleanText(body.county, 64);
      const town = cleanText(body.town, 64);
      const channelRaw = String(body.channel || 'in_app').trim() as PriceAlertChannel;
      const channel: PriceAlertChannel = VALID_ALERT_CHANNELS.has(channelRaw)
        ? channelRaw
        : 'in_app';
      const recipientContact = cleanText(body.recipient_contact, 120);
      const idempotencyKey = await scopePriceIntelligenceIdempotencyKey(
        rawIdempotencyKey, idemBiz, '__user__', 'alerts:create', `${canonicalId}:${alertType}`
      );
      const replay = await checkIdempotencyReplay(env.DB, idemBiz, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const nowIso = new Date().toISOString();
      const id = nextId('palrt');

      const alertRecord: PriceAlertRecord = {
        id,
        business_id: '__consumer__',
        branch_id: 'main',
        owner_uid: user.uid,
        canonical_id: canonicalId,
        product_name_snapshot: productName,
        alert_type: alertType,
        target_price_minor: targetPriceMinor,
        min_drop_bps: minDropBps,
        county,
        town,
        channel,
        recipient_contact: recipientContact,
        status: 'ACTIVE',
        baseline_price_minor: baselinePriceMinor,
        last_notified_price_minor: null,
        last_triggered_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const bus = new D1JobBus(env.DB);
      const evalJob = await bus.enqueue({
        business_id: '__consumer__',
        branch_id: 'main',
        type: 'price_alert_eval',
        payload: {
          canonical_id: canonicalId,
          owner_uid: user.uid,
          alert_id: id,
        },
        idempotency_key: `new_alert:${id}`,
      });

      const result = {
        ok: true,
        alert: alertRecord,
        eval_job_id: evalJob.job.id,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO price_alerts (
            id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
            alert_type, target_price_minor, min_drop_bps, county, town, channel,
            recipient_contact, status, baseline_price_minor, last_notified_price_minor,
            last_triggered_at, idempotency_key, created_at, updated_at
          ) VALUES (?, '__consumer__', 'main', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, NULL, NULL, ?, ?, ?)`
        ).bind(
          id,
          user.uid,
          canonicalId,
          productName,
          alertType,
          targetPriceMinor,
          minDropBps,
          county,
          town,
          channel,
          recipientContact,
          baselinePriceMinor,
          idempotencyKey,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, idemBiz, idempotencyKey, 'price_alerts', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    router.patch('/api/v2/price-intelligence/alerts/:id', async ({ request, env, params }) => {
      const user = await requireSessionUser(request, env);
      const alertId = cleanText(params.id, 96);
      if (!alertId) {
        throw new GuardError(400, 'MISSING_ALERT_ID', 'Alert ID is required.');
      }
      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idemBiz = `usr_${user.uid}`;

      const existing = await env.DB.prepare(
        'SELECT * FROM price_alerts WHERE id = ? AND owner_uid = ? LIMIT 1'
      )
        .bind(alertId, user.uid)
        .first<PriceAlertRecord>();
      if (!existing) {
        throw new GuardError(404, 'NOT_FOUND', 'Price alert not found.');
      }
      const idempotencyKey = await scopePriceIntelligenceIdempotencyKey(
        rawIdempotencyKey, idemBiz, '__user__', 'alerts:update', alertId
      );
      const replay = await checkIdempotencyReplay(env.DB, idemBiz, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nextStatus =
        typeof body.status === 'string' && VALID_ALERT_STATUSES.has(body.status as PriceAlertStatus)
          ? (body.status as PriceAlertStatus)
          : existing.status;
      const nextTargetMinor =
        body.target_price_minor !== undefined
          ? body.target_price_minor === null
            ? null
            : Math.max(0, Math.trunc(Number(body.target_price_minor)))
          : existing.target_price_minor;
      const nextChannel =
        typeof body.channel === 'string' && VALID_ALERT_CHANNELS.has(body.channel as PriceAlertChannel)
          ? (body.channel as PriceAlertChannel)
          : existing.channel;
      const nowIso = new Date().toISOString();

      const updated: PriceAlertRecord = {
        ...existing,
        status: nextStatus,
        target_price_minor: nextTargetMinor,
        channel: nextChannel,
        updated_at: nowIso,
      };
      const result = { ok: true, alert: updated };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE price_alerts
           SET status = ?, target_price_minor = ?, channel = ?, updated_at = ?
           WHERE id = ? AND owner_uid = ?`
        ).bind(nextStatus, nextTargetMinor, nextChannel, nowIso, alertId, user.uid),
        buildIdempotencyStatement(env.DB, idemBiz, idempotencyKey, 'price_alerts', alertId, result, nowIso),
      ]);

      return jsonResponse(result);
    });

    router.post(
      '/api/v2/price-intelligence/alerts/deliveries/:id/read',
      async ({ request, env, params }) => {
        const user = await requireSessionUser(request, env);
        const deliveryId = cleanText(params.id, 96);
        if (!deliveryId) {
          throw new GuardError(400, 'MISSING_DELIVERY_ID', 'Delivery ID is required.');
        }
        const nowIso = new Date().toISOString();
        await env.DB.prepare(
          `UPDATE price_alert_deliveries
           SET read_at = COALESCE(read_at, ?)
           WHERE id = ? AND owner_uid = ?`
        )
          .bind(nowIso, deliveryId, user.uid)
          .run();
        return jsonResponse({ ok: true, id: deliveryId, read_at: nowIso });
      }
    );

    router.post('/api/v2/price-intelligence/alerts/evaluate', async ({ request, env }) => {
      const user = await requireSessionUser(request, env);
      const body = await readJsonBody(request);
      const canonicalId = cleanText(body.canonical_id, 96);
      if (canonicalId) {
        const canonical = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
          .bind(canonicalId)
          .first<{ id: string }>();
        if (!canonical) throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');
      }
      const nowIso = new Date().toISOString();
      const res = await runPriceAlertEvaluation(env, {
        canonicalId,
        ownerUid: user.uid,
        dispatchMode: 'inline',
        nowIso,
      });
      return jsonResponse({ ok: true, ...res });
    });

    // 8. Basket Optimiser v2 (Single-Shop vs 2-Store Split + Substitutions + Freshness + Transport Fare)
    router.post('/api/v2/price-intelligence/basket-optimize', async ({ request, env }) => {
      const body = await readJsonBody(request);
      const rawItems = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
      const demandItems: BasketDemandItemV2[] = rawItems
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
        .map((it, idx) => ({
          id: cleanText(it.id, 64) || `item_${idx + 1}`,
          product: cleanText(it.product, 120) || '',
          canonical_id: cleanText(it.canonical_id, 96),
          brand: cleanText(it.brand, 64),
          unit: cleanText(it.unit, 32),
          qty: Math.max(1, Number(it.qty || 1)),
          baseline_unit_price_minor:
            it.baseline_unit_price_minor !== null && it.baseline_unit_price_minor !== undefined
              ? Math.max(0, Math.trunc(Number(it.baseline_unit_price_minor)))
              : null,
          allow_substitutes: it.allow_substitutes !== false,
        }))
        .filter((d) => d.product.length > 0);

      const originObj =
        body.origin && typeof body.origin === 'object'
          ? (body.origin as Record<string, unknown>)
          : {};
      const originCounty = cleanText(originObj.county, 64) || 'Nairobi';
      const originTown = cleanText(originObj.town, 64) || 'Nairobi CBD';
      const transportMode = (cleanText(body.transport_mode, 32) || 'matatu') as TransportMode;
      const maxDistanceKm =
        typeof body.max_distance_km === 'number' && Number.isFinite(body.max_distance_km)
          ? Math.max(1, Math.min(300, body.max_distance_km))
          : undefined;
      const asOfIso = cleanText(body.as_of_iso, 32) || new Date().toISOString();

      const [rulesRows, rawOffers, dbSubstitutes, liveAds] = await Promise.all([
        loadActivePriceIntelligenceRules(env.DB, '*'),
        loadBoundedMarketOffers(env.DB, {}),
        loadActiveSubstitutes(env.DB, null),
        loadLiveAds(env.DB),
      ]);

      const optimized = optimizeBasketV2({
        demand_items: demandItems,
        offers: rawOffers,
        substitutes: dbSubstitutes,
        ads: liveAds,
        origin: { county: originCounty, town: originTown },
        transport_mode: transportMode,
        max_distance_km: maxDistanceKm,
        rules: rulesRows,
        as_of_iso: asOfIso,
        limit: 6,
      });

      return jsonResponse(optimized);
    });
  },
};
