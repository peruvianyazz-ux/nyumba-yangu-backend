import {
  buildSynonymAwareCanonicalKey,
  buildValidatedNetworkListing,
  CanonicalCatalogError,
  normalizeAliasPhrase,
  normalizeCanonicalImages,
  normalizePackagingHierarchy,
  normalizeSourceProvenance,
  parseJsonArraySafe,
  parseJsonObjectSafe,
  presentNetworkOffer,
  resolveEffectiveRegulatoryClass,
  resolveItemToCanonicalCatalog,
  validateAndNormalizeGtin,
} from '../../../src/shared/canonicalCatalog/engine.ts';
import type {
  CanonicalCatalogItem,
  CanonicalImageAsset,
  CanonicalModerationQueueItem,
  CanonicalPackagingLevel,
  CanonicalProductAlias,
  CanonicalRegulatoryClassRule,
  CanonicalSellerMapping,
  CanonicalSourceProvenance,
  CanonicalTokenSynonym,
  CommerceListingType,
  ModerationSuggestedMatch,
  SellerIdentifierType,
} from '../../../src/shared/canonicalCatalog/types.ts';
import type { Env } from '../../index.ts';
import {
  assertPlatformAdmin,
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolvePlatformTargetBusinessId,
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
import type { WorkerModule } from '../registry.ts';

interface RawCanonicalCatalogRow {
  id: string;
  name: string;
  canonical_key: string;
  department: string;
  category: string;
  brand: string | null;
  unit: string;
  specs: string | null;
  ref_price: number;
  barcode: string | null;
  store_hint: string | null;
  county: string | null;
  gtin?: string | null;
  manufacturer?: string | null;
  standard_name?: string | null;
  attributes_json?: string | null;
  packaging_hierarchy_json?: string | null;
  unit_of_measure?: string | null;
  regulatory_class_code?: string | null;
  images_json?: string | null;
  source_provenance_json?: string | null;
  ref_price_minor?: number | null;
  verification_status?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

interface RawSellerMappingRow {
  id: string;
  business_id: string;
  branch_id: string;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier_type: SellerIdentifierType;
  seller_identifier: string;
  canonical_id: string;
  original_description: string;
  original_brand: string | null;
  original_unit: string | null;
  original_gtin: string | null;
  original_specs: string | null;
  normalized_token_key: string | null;
  mapping_status: CanonicalSellerMapping['mapping_status'];
  match_method: CanonicalSellerMapping['match_method'];
  confidence_bps: number;
  source_provenance_json: string;
  created_at: string;
  updated_at: string;
}

interface RawModerationQueueRow {
  id: string;
  business_id: string;
  branch_id: string;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier_type: SellerIdentifierType;
  seller_identifier: string;
  original_description: string;
  original_brand: string | null;
  original_unit: string | null;
  extracted_gtin: string | null;
  category_hint: string | null;
  unit_price_minor: number;
  normalized_token_key: string | null;
  suggested_matches_json: string;
  top_candidate_canonical_id: string | null;
  top_candidate_score_bps: number;
  status: CanonicalModerationQueueItem['status'];
  resolved_canonical_id: string | null;
  resolution_note: string | null;
  create_alias_on_approve: number;
  submitted_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawNetworkListingRow {
  id: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  seller_mapping_id: string | null;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier: string;
  seller_description: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  currency: string;
  price_minor: number;
  promo_price_minor: number | null;
  platform_controlled_stock: number;
  stock_control_mode: string;
  reported_available_qty: number | null;
  external_offer_url: string | null;
  disclosure_text: string;
  attributes_json: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  updated_at: string;
}

function hydrateCanonicalRow(r: RawCanonicalCatalogRow): CanonicalCatalogItem {
  const refPriceMinor =
    r.ref_price_minor !== undefined && r.ref_price_minor !== null && Number(r.ref_price_minor) > 0
      ? Math.trunc(Number(r.ref_price_minor))
      : Math.max(0, Math.round(Number(r.ref_price || 0) * 100));
  return {
    id: r.id,
    name: r.name,
    standard_name: (r.standard_name || r.name || '').trim(),
    canonical_key: r.canonical_key,
    gtin: r.gtin || r.barcode || null,
    barcode: r.barcode || r.gtin || null,
    brand: r.brand || null,
    manufacturer: r.manufacturer || null,
    department: r.department,
    category: r.category,
    unit: r.unit,
    unit_of_measure: (r.unit_of_measure || r.unit || 'unit').trim(),
    specs: r.specs || null,
    attributes: parseJsonObjectSafe<Record<string, string | number | boolean>>(r.attributes_json, {}),
    packaging_hierarchy: parseJsonArraySafe<CanonicalPackagingLevel>(r.packaging_hierarchy_json, []),
    regulatory_class_code: (r.regulatory_class_code || 'UNCLASSIFIED').trim(),
    images: parseJsonArraySafe<CanonicalImageAsset>(r.images_json, []),
    source_provenance: parseJsonObjectSafe<CanonicalSourceProvenance>(r.source_provenance_json, {
      source_system: 'legacy_catalog',
      confidence_bps: 5000,
    }),
    ref_price_minor: refPriceMinor,
    store_hint: r.store_hint || null,
    county: r.county || null,
    verification_status: r.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    status: r.status === 'DRAFT' || r.status === 'ARCHIVED' ? r.status : 'ACTIVE',
    created_at: r.created_at || null,
    updated_at: r.updated_at || null,
  };
}

function hydrateSellerMappingRow(r: RawSellerMappingRow): CanonicalSellerMapping {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    listing_type: r.listing_type,
    partner_code: r.partner_code,
    seller_identifier_type: r.seller_identifier_type,
    seller_identifier: r.seller_identifier,
    canonical_id: r.canonical_id,
    original_description: r.original_description,
    original_brand: r.original_brand,
    original_unit: r.original_unit,
    original_gtin: r.original_gtin,
    original_specs: r.original_specs,
    normalized_token_key: r.normalized_token_key,
    mapping_status: r.mapping_status,
    match_method: r.match_method,
    confidence_bps: Number(r.confidence_bps || 0),
    source_provenance: parseJsonObjectSafe<CanonicalSourceProvenance>(r.source_provenance_json, {
      source_system: 'seller_mapping',
      confidence_bps: Number(r.confidence_bps || 10000),
    }),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function hydrateQueueRow(r: RawModerationQueueRow): CanonicalModerationQueueItem {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    listing_type: r.listing_type,
    partner_code: r.partner_code,
    seller_identifier_type: r.seller_identifier_type,
    seller_identifier: r.seller_identifier,
    original_description: r.original_description,
    original_brand: r.original_brand,
    original_unit: r.original_unit,
    extracted_gtin: r.extracted_gtin,
    category_hint: r.category_hint,
    unit_price_minor: Math.trunc(Number(r.unit_price_minor || 0)),
    normalized_token_key: r.normalized_token_key,
    suggested_matches: parseJsonArraySafe<ModerationSuggestedMatch>(r.suggested_matches_json, []),
    top_candidate_canonical_id: r.top_candidate_canonical_id,
    top_candidate_score_bps: Number(r.top_candidate_score_bps || 0),
    status: r.status,
    resolved_canonical_id: r.resolved_canonical_id,
    resolution_note: r.resolution_note,
    create_alias_on_approve: Boolean(r.create_alias_on_approve),
    submitted_by: r.submitted_by,
    reviewed_by: r.reviewed_by,
    reviewed_at: r.reviewed_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function handleDomainErr(err: unknown): never {
  if (err instanceof CanonicalCatalogError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

const VALID_LISTING_TYPES = new Set<CommerceListingType>(['direct_vendor', 'partner', 'affiliate']);
const VALID_ID_TYPES = new Set<SellerIdentifierType>([
  'SKU_CODE',
  'SKU_ID',
  'BARCODE_GTIN',
  'PARTNER_ITEM_ID',
  'AFFILIATE_OFFER_ID',
]);

async function loadActiveSynonymsBounded(db: Env['DB']): Promise<CanonicalTokenSynonym[]> {
  const res = await db
    .prepare(
      `SELECT id, synonym_type, source_term, target_term, locale, effective_from, effective_to,
              verification_status, active, notes
       FROM canonical_token_synonyms
       WHERE active = 1
       ORDER BY effective_from DESC
       LIMIT 150`
    )
    .all<CanonicalTokenSynonym>()
    .catch(() => ({ results: [] as CanonicalTokenSynonym[] }));
  return res.results || [];
}

async function loadBoundedCandidatesForResolution(
  db: Env['DB'],
  opts: {
    cleanGtin: string | null;
    normPhrase: string;
    normTokenKey: string;
    tokens: string[];
  }
): Promise<{
  catalogItems: CanonicalCatalogItem[];
  aliases: CanonicalProductAlias[];
}> {
  const [gtinRows, aliasRows] = await Promise.all([
    opts.cleanGtin
      ? db
          .prepare(
            `SELECT * FROM canonical_catalog
             WHERE gtin = ? OR barcode = ?
             LIMIT 10`
          )
          .bind(opts.cleanGtin, opts.cleanGtin)
          .all<RawCanonicalCatalogRow>()
          .catch(() => ({ results: [] as RawCanonicalCatalogRow[] }))
      : Promise.resolve({ results: [] as RawCanonicalCatalogRow[] }),
    opts.normPhrase || opts.normTokenKey
      ? db
          .prepare(
            `SELECT * FROM canonical_product_aliases
             WHERE active = 1
               AND (normalized_alias_text = ? OR normalized_token_key = ?)
             LIMIT 25`
          )
          .bind(opts.normPhrase, opts.normTokenKey)
          .all<CanonicalProductAlias>()
          .catch(() => ({ results: [] as CanonicalProductAlias[] }))
      : Promise.resolve({ results: [] as CanonicalProductAlias[] }),
  ]);

  const matchedMap = new Map<string, CanonicalCatalogItem>();
  for (const r of gtinRows.results || []) {
    matchedMap.set(r.id, hydrateCanonicalRow(r));
  }

  const aliasCanonicalIds = Array.from(
    new Set((aliasRows.results || []).map((a) => a.canonical_id).filter(Boolean))
  ).slice(0, 20);
  if (aliasCanonicalIds.length > 0) {
    const ph = aliasCanonicalIds.map(() => '?').join(', ');
    const aliasCats = await db
      .prepare(`SELECT * FROM canonical_catalog WHERE id IN (${ph}) LIMIT 20`)
      .bind(...aliasCanonicalIds)
      .all<RawCanonicalCatalogRow>()
      .catch(() => ({ results: [] as RawCanonicalCatalogRow[] }));
    for (const r of aliasCats.results || []) {
      matchedMap.set(r.id, hydrateCanonicalRow(r));
    }
  }

  // If no exact GTIN/alias hit, fetch a bounded candidate set using up to 4 token LIKE filters (max 80 rows)
  if (matchedMap.size === 0) {
    const queryToks = opts.tokens
      .filter((t) => t.length >= 3 && !/^\d/.test(t))
      .slice(0, 8);
    if (queryToks.length > 0) {
      const orClauses = [
        'canonical_key = ?',
        ...queryToks.flatMap(() => [
          'canonical_key LIKE ?',
          "LOWER(COALESCE(standard_name, name)) LIKE ?",
        ]),
      ];
      const likeBinds = queryToks.flatMap((t) => [`%${t}%`, `%${t}%`]);
      const candRes = await db
        .prepare(
          `SELECT * FROM canonical_catalog
           WHERE COALESCE(status, 'ACTIVE') != 'ARCHIVED'
             AND (${orClauses.join(' OR ')})
           LIMIT 80`
        )
        .bind(opts.normTokenKey, ...likeBinds)
        .all<RawCanonicalCatalogRow>()
        .catch(() => ({ results: [] as RawCanonicalCatalogRow[] }));
      for (const r of candRes.results || []) {
        matchedMap.set(r.id, hydrateCanonicalRow(r));
      }
    } else {
      const candRes = await db
        .prepare(
          `SELECT * FROM canonical_catalog
           WHERE COALESCE(status, 'ACTIVE') != 'ARCHIVED'
           LIMIT 40`
        )
        .all<RawCanonicalCatalogRow>()
        .catch(() => ({ results: [] as RawCanonicalCatalogRow[] }));
      for (const r of candRes.results || []) {
        matchedMap.set(r.id, hydrateCanonicalRow(r));
      }
    }
  }

  return {
    catalogItems: Array.from(matchedMap.values()),
    aliases: aliasRows.results || [],
  };
}

async function scopeCanonicalCatalogIdempotencyKey(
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

export const canonicalCatalogModule: WorkerModule = {
  name: 'canonical_catalog',
  register(router) {
    // 1. Public/Consumer Bounded Resolution ("rice pishori" === "pishori rice" === "mchele pishori" or GTIN)
    router.get('/api/v2/canonical-catalog/resolve', async ({ env, url }) => {
      const q = cleanText(url.searchParams.get('q'), 160) || '';
      const rawGtin = cleanText(url.searchParams.get('gtin'), 32);
      const brand = cleanText(url.searchParams.get('brand'), 80);
      const unit = cleanText(url.searchParams.get('unit'), 40);
      const asOf = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();

      if (!q && !rawGtin) {
        throw new GuardError(400, 'MISSING_QUERY', 'Provide q or gtin to resolve a canonical product.');
      }

      const gtinCheck = rawGtin ? validateAndNormalizeGtin(rawGtin) : null;
      const cleanGtin = gtinCheck?.valid ? gtinCheck.gtin : null;
      const synonyms = await loadActiveSynonymsBounded(env.DB);
      const normKey = buildSynonymAwareCanonicalKey({
        name: q,
        brand,
        unit,
        synonyms,
        asOfDate: asOf,
      });
      const normPhrase = normalizeAliasPhrase(q);
      const tokens = normKey ? normKey.split('|') : [];

      const { catalogItems, aliases } = await loadBoundedCandidatesForResolution(env.DB, {
        cleanGtin,
        normPhrase,
        normTokenKey: normKey,
        tokens,
      });

      const resolution = resolveItemToCanonicalCatalog({
        input: {
          description: q || cleanGtin || '',
          brand,
          unit,
          gtin: rawGtin,
          asOfDate: asOf,
        },
        catalogItems,
        aliases,
        synonyms,
      });

      const matchedItem = resolution.canonical_id
        ? catalogItems.find((c) => c.id === resolution.canonical_id) || null
        : null;

      let regulatoryClass: CanonicalRegulatoryClassRule | null = null;
      let offers: ReturnType<typeof presentNetworkOffer>[] = [];
      if (matchedItem) {
        const [regRes, offersRes] = await Promise.all([
          env.DB.prepare(
            `SELECT * FROM canonical_regulatory_classes
             WHERE class_code = ? AND active = 1
             ORDER BY effective_from DESC
             LIMIT 10`
          )
            .bind(matchedItem.regulatory_class_code || 'UNCLASSIFIED')
            .all<CanonicalRegulatoryClassRule>()
            .catch(() => ({ results: [] as CanonicalRegulatoryClassRule[] })),
          env.DB.prepare(
            `SELECT * FROM commerce_network_listings
             WHERE canonical_id = ? AND status = 'ACTIVE'
             ORDER BY COALESCE(promo_price_minor, price_minor) ASC
             LIMIT 50`
          )
            .bind(matchedItem.id)
            .all<RawNetworkListingRow>()
            .catch(() => ({ results: [] as RawNetworkListingRow[] })),
        ]);
        regulatoryClass = resolveEffectiveRegulatoryClass(
          regRes.results || [],
          matchedItem.regulatory_class_code || 'UNCLASSIFIED',
          asOf
        );
        offers = (offersRes.results || []).map((o) => presentNetworkOffer(o));
      }

      return jsonResponse({
        ok: true,
        query: q,
        normalized_token_key: resolution.normalized_token_key,
        resolution,
        canonical_item: matchedItem,
        regulatory_class: regulatoryClass,
        offers,
      });
    });

    // 2. Public/Consumer Offers Feed per Canonical Product (strictly separates direct_vendor, partner, affiliate)
    router.get('/api/v2/canonical-catalog/offers', async ({ env, url }) => {
      const canonicalId = cleanText(url.searchParams.get('canonical_id'), 80);
      const rawType = cleanText(url.searchParams.get('listing_type'), 24) as CommerceListingType | null;
      const asOf = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      if (!canonicalId) {
        throw new GuardError(400, 'MISSING_CANONICAL_ID', 'canonical_id is required.');
      }
      if (rawType && !VALID_LISTING_TYPES.has(rawType)) {
        throw new GuardError(400, 'INVALID_LISTING_TYPE', 'listing_type must be direct_vendor, partner, or affiliate.');
      }

      const [catRow, offersRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM canonical_catalog WHERE id = ? LIMIT 1')
          .bind(canonicalId)
          .first<RawCanonicalCatalogRow>(),
        rawType
          ? env.DB.prepare(
              `SELECT * FROM commerce_network_listings
               WHERE canonical_id = ? AND listing_type = ? AND status = 'ACTIVE'
               ORDER BY COALESCE(promo_price_minor, price_minor) ASC
               LIMIT 60`
            )
              .bind(canonicalId, rawType)
              .all<RawNetworkListingRow>()
          : env.DB.prepare(
              `SELECT * FROM commerce_network_listings
               WHERE canonical_id = ? AND status = 'ACTIVE'
               ORDER BY COALESCE(promo_price_minor, price_minor) ASC
               LIMIT 60`
            )
              .bind(canonicalId)
              .all<RawNetworkListingRow>(),
      ]);

      if (!catRow) {
        throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product not found.');
      }

      const item = hydrateCanonicalRow(catRow);
      const regRes = await env.DB.prepare(
        `SELECT * FROM canonical_regulatory_classes
         WHERE class_code = ? AND active = 1
         ORDER BY effective_from DESC
         LIMIT 10`
      )
        .bind(item.regulatory_class_code || 'UNCLASSIFIED')
        .all<CanonicalRegulatoryClassRule>()
        .catch(() => ({ results: [] as CanonicalRegulatoryClassRule[] }));

      const offers = (offersRes.results || []).map((r) => presentNetworkOffer(r));
      const directOffers = offers.filter((o) => o.listing_type === 'direct_vendor');
      const partnerOffers = offers.filter((o) => o.listing_type === 'partner');
      const affiliateOffers = offers.filter((o) => o.listing_type === 'affiliate');

      return jsonResponse({
        ok: true,
        canonical_item: item,
        regulatory_class: resolveEffectiveRegulatoryClass(
          regRes.results || [],
          item.regulatory_class_code || 'UNCLASSIFIED',
          asOf
        ),
        offers,
        grouped_offers: {
          direct_vendor: directOffers,
          partner: partnerOffers,
          affiliate: affiliateOffers,
        },
        summary: {
          total_offers: offers.length,
          direct_vendor_count: directOffers.length,
          partner_count: partnerOffers.length,
          affiliate_count: affiliateOffers.length,
          platform_controlled_offers_count: offers.filter((o) => o.platform_controlled_stock).length,
        },
      });
    });

    // 3. Effective-dated Regulatory Classes
    router.get('/api/v2/canonical-catalog/regulatory-classes', async ({ env, url }) => {
      const asOf = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      const res = await env.DB.prepare(
        `SELECT * FROM canonical_regulatory_classes
         WHERE active = 1
         ORDER BY class_code ASC, effective_from DESC
         LIMIT 80`
      )
        .all<CanonicalRegulatoryClassRule>();
      const rows = res.results || [];
      const seenCodes = new Set<string>();
      const effectiveRows: CanonicalRegulatoryClassRule[] = [];
      for (const r of rows) {
        if (seenCodes.has(r.class_code)) continue;
        const resolved = resolveEffectiveRegulatoryClass(rows, r.class_code, asOf);
        if (resolved) {
          seenCodes.add(r.class_code);
          effectiveRows.push(resolved);
        }
      }
      return jsonResponse({ ok: true, as_of_date: asOf, regulatory_classes: effectiveRows, rows });
    });

    router.post('/api/v2/canonical-catalog/regulatory-classes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      requirePermission(ctx, 'admin.catalog');
      const body = await readJsonBody(request);
      const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const classCode = String(body.class_code || '').trim().toUpperCase().slice(0, 64);
      const authorityCode = String(body.authority_code || 'MAZE_CATALOG').trim().toUpperCase().slice(0, 48);
      const name = cleanText(body.name, 140);
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      if (!classCode || !name) {
        throw new GuardError(400, 'INVALID_REGULATORY_CLASS', 'class_code and name are required.');
      }

      const id = cleanText(body.id, 64) || nextId('regcls');
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const rule: CanonicalRegulatoryClassRule = {
        id,
        class_code: classCode,
        authority_code: authorityCode,
        name,
        requires_license: body.requires_license ? 1 : 0,
        requires_batch_expiry: body.requires_batch_expiry ? 1 : 0,
        restricted_channel_only: body.restricted_channel_only ? 1 : 0,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verStatus,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 240),
      };
      const result = { ok: true, regulatory_class: rule };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_regulatory_classes (
            id, class_code, authority_code, name, requires_license, requires_batch_expiry,
            restricted_channel_only, effective_from, effective_to, verification_status,
            active, notes, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(class_code, effective_from) DO UPDATE SET
            authority_code = excluded.authority_code,
            name = excluded.name,
            requires_license = excluded.requires_license,
            requires_batch_expiry = excluded.requires_batch_expiry,
            restricted_channel_only = excluded.restricted_channel_only,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          rule.id,
          rule.class_code,
          rule.authority_code,
          rule.name,
          rule.requires_license,
          rule.requires_batch_expiry,
          rule.restricted_channel_only,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          rule.active,
          rule.notes,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_regulatory_classes', rule.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 4. Canonical Catalog Items (Admin/Curator Management + Authenticated Lookup)
    router.get('/api/v2/canonical-catalog/items', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const readScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', readScope === '__consolidated__' ? undefined : readScope);
      const q = cleanText(url.searchParams.get('q'), 120) || '';
      const statusFilter = cleanText(url.searchParams.get('status'), 20);
      const limit = Math.min(80, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '40', 10) || 40));

      const where: string[] = [];
      const binds: unknown[] = [];
      if (statusFilter) {
        where.push("COALESCE(status, 'ACTIVE') = ?");
        binds.push(statusFilter.toUpperCase());
      }
      if (q) {
        const likeQ = `%${q.toLowerCase()}%`;
        where.push(
          "(LOWER(COALESCE(standard_name, name)) LIKE ? OR LOWER(COALESCE(brand, '')) LIKE ? OR LOWER(COALESCE(manufacturer, '')) LIKE ? OR COALESCE(gtin, barcode, '') = ? OR canonical_key LIKE ?)"
        );
        binds.push(likeQ, likeQ, likeQ, q, `%${q.toLowerCase()}%`);
      }
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const res = await env.DB.prepare(
        `SELECT * FROM canonical_catalog ${whereSql} ORDER BY COALESCE(updated_at, '') DESC, name ASC LIMIT ?`
      )
        .bind(...binds, limit)
        .all<RawCanonicalCatalogRow>();

      return jsonResponse({
        ok: true,
        items: (res.results || []).map(hydrateCanonicalRow),
      });
    });

    router.post('/api/v2/canonical-catalog/items', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      requirePermission(ctx, 'admin.catalog');
      const body = await readJsonBody(request);
      const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const standardName = cleanText(body.standard_name || body.name, 160);
      if (!standardName) {
        throw new GuardError(400, 'INVALID_STANDARD_NAME', 'standard_name is required.');
      }

      let cleanGtin: string | null = null;
      if (body.gtin || body.barcode) {
        const gtinCheck = validateAndNormalizeGtin(String(body.gtin || body.barcode));
        if (!gtinCheck.valid) {
          throw new GuardError(400, 'INVALID_GTIN', gtinCheck.reason || 'Invalid GTIN check digit.');
        }
        cleanGtin = gtinCheck.gtin;
      }

      const brand = cleanText(body.brand, 80);
      const manufacturer = cleanText(body.manufacturer, 100);
      const department = cleanText(body.department, 64) || 'Pantry & Kitchen';
      const category = cleanText(body.category, 64) || department;
      const unitOfMeasure = cleanText(body.unit_of_measure || body.unit, 32) || 'unit';
      const regulatoryClassCode = (cleanText(body.regulatory_class_code, 64) || 'UNCLASSIFIED').toUpperCase();
      const refPriceMinor = Math.max(0, Math.trunc(Number(body.ref_price_minor ?? 0) || 0));

      let packagingHierarchy: CanonicalPackagingLevel[] = [];
      let images: CanonicalImageAsset[] = [];
      try {
        packagingHierarchy = normalizePackagingHierarchy(
          Array.isArray(body.packaging_hierarchy) ? (body.packaging_hierarchy as Partial<CanonicalPackagingLevel>[]) : [],
          unitOfMeasure
        );
        images = normalizeCanonicalImages(
          Array.isArray(body.images) ? (body.images as Partial<CanonicalImageAsset>[]) : []
        );
      } catch (err) {
        handleDomainErr(err);
      }

      const attributes =
        body.attributes && typeof body.attributes === 'object' && !Array.isArray(body.attributes)
          ? (body.attributes as Record<string, string | number | boolean>)
          : {};
      const provenance = normalizeSourceProvenance(
        body.source_provenance && typeof body.source_provenance === 'object'
          ? (body.source_provenance as Partial<CanonicalSourceProvenance>)
          : { source_system: 'maze_admin', verified_by: effectiveActorUid(ctx) },
        'maze_admin'
      );

      const synonyms = await loadActiveSynonymsBounded(env.DB);
      const canonicalKey = buildSynonymAwareCanonicalKey({
        name: standardName,
        brand,
        unit: unitOfMeasure,
        synonyms,
      });
      const id = cleanText(body.id, 64) || nextId('canon');
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const status =
        body.status === 'DRAFT' || body.status === 'ARCHIVED' ? body.status : 'ACTIVE';
      const nowIso = new Date().toISOString();
      const specs = cleanText(body.specs, 240);
      const refPriceKes = Math.round(refPriceMinor) / 100;

      const item: CanonicalCatalogItem = {
        id,
        name: standardName,
        standard_name: standardName,
        canonical_key: canonicalKey || normalizeAliasPhrase(standardName),
        gtin: cleanGtin,
        barcode: cleanGtin,
        brand,
        manufacturer,
        department,
        category,
        unit: unitOfMeasure,
        unit_of_measure: unitOfMeasure,
        specs,
        attributes,
        packaging_hierarchy: packagingHierarchy,
        regulatory_class_code: regulatoryClassCode,
        images,
        source_provenance: provenance,
        ref_price_minor: refPriceMinor,
        store_hint: cleanText(body.store_hint, 120),
        county: cleanText(body.county, 64),
        verification_status: verStatus,
        status,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const normAlias = normalizeAliasPhrase(standardName);
      const normTokenKey = buildSynonymAwareCanonicalKey({ name: standardName, synonyms });
      const aliasId = nextId('calias');
      const result = { ok: true, item };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_catalog (
            id, name, canonical_key, department, category, brand, unit, specs,
            ref_price, barcode, store_hint, county, search_text,
            gtin, manufacturer, standard_name, attributes_json, packaging_hierarchy_json,
            unit_of_measure, regulatory_class_code, images_json, source_provenance_json,
            ref_price_minor, verification_status, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            canonical_key = excluded.canonical_key,
            department = excluded.department,
            category = excluded.category,
            brand = excluded.brand,
            unit = excluded.unit,
            specs = excluded.specs,
            ref_price = excluded.ref_price,
            barcode = excluded.barcode,
            gtin = excluded.gtin,
            manufacturer = excluded.manufacturer,
            standard_name = excluded.standard_name,
            attributes_json = excluded.attributes_json,
            packaging_hierarchy_json = excluded.packaging_hierarchy_json,
            unit_of_measure = excluded.unit_of_measure,
            regulatory_class_code = excluded.regulatory_class_code,
            images_json = excluded.images_json,
            source_provenance_json = excluded.source_provenance_json,
            ref_price_minor = excluded.ref_price_minor,
            verification_status = excluded.verification_status,
            status = excluded.status,
            updated_at = excluded.updated_at`
        ).bind(
          item.id,
          item.name,
          item.canonical_key,
          item.department,
          item.category,
          item.brand,
          item.unit,
          item.specs,
          refPriceKes,
          item.barcode,
          item.store_hint ?? null,
          item.county ?? null,
          `${item.standard_name} ${item.brand || ''} ${item.manufacturer || ''} ${item.gtin || ''}`.trim(),
          item.gtin,
          item.manufacturer,
          item.standard_name,
          JSON.stringify(item.attributes),
          JSON.stringify(item.packaging_hierarchy),
          item.unit_of_measure,
          item.regulatory_class_code,
          JSON.stringify(item.images),
          JSON.stringify(item.source_provenance),
          item.ref_price_minor,
          item.verification_status,
          item.status,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO canonical_product_aliases (
            id, canonical_id, alias_text, normalized_alias_text, normalized_token_key,
            locale, source_kind, active, verification_status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'en-KE', 'CURATED', 1, ?, ?, ?, ?)
          ON CONFLICT(canonical_id, normalized_alias_text) DO UPDATE SET
            normalized_token_key = excluded.normalized_token_key,
            active = 1,
            updated_at = excluded.updated_at`
        ).bind(
          aliasId,
          item.id,
          item.standard_name,
          normAlias,
          normTokenKey || item.canonical_key,
          verStatus,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_catalog', item.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 5. Aliases & Synonyms Management
    router.get('/api/v2/canonical-catalog/aliases', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const readScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', readScope === '__consolidated__' ? undefined : readScope);
      const canonicalId = cleanText(url.searchParams.get('canonical_id'), 64);
      const res = canonicalId
        ? await env.DB.prepare(
            `SELECT * FROM canonical_product_aliases
             WHERE canonical_id = ?
             ORDER BY created_at DESC
             LIMIT 100`
          )
            .bind(canonicalId)
            .all<CanonicalProductAlias>()
        : await env.DB.prepare(
            `SELECT * FROM canonical_product_aliases
             WHERE active = 1
             ORDER BY created_at DESC
             LIMIT 120`
          ).all<CanonicalProductAlias>();
      return jsonResponse({ ok: true, aliases: res.results || [] });
    });

    router.post('/api/v2/canonical-catalog/aliases', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      requirePermission(ctx, 'admin.catalog');
      const body = await readJsonBody(request);
      const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const canonicalId = cleanText(body.canonical_id, 64);
      const aliasText = cleanText(body.alias_text, 160);
      if (!canonicalId || !aliasText) {
        throw new GuardError(400, 'INVALID_ALIAS', 'canonical_id and alias_text are required.');
      }

      const catExists = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
        .bind(canonicalId)
        .first<{ id: string }>();
      if (!catExists) {
        throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');
      }

      const synonyms = await loadActiveSynonymsBounded(env.DB);
      const normalizedAliasText = normalizeAliasPhrase(aliasText);
      const normalizedTokenKey = buildSynonymAwareCanonicalKey({ name: aliasText, synonyms });
      const id = cleanText(body.id, 64) || nextId('calias');
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const sourceKind =
        body.source_kind === 'MODERATION_APPROVED' ||
        body.source_kind === 'VENDOR_IMPORT' ||
        body.source_kind === 'PARTNER_FEED'
          ? body.source_kind
          : 'CURATED';
      const nowIso = new Date().toISOString();
      const alias: CanonicalProductAlias = {
        id,
        canonical_id: canonicalId,
        alias_text: aliasText,
        normalized_alias_text: normalizedAliasText,
        normalized_token_key: normalizedTokenKey,
        locale: cleanText(body.locale, 16) || 'en-KE',
        source_kind: sourceKind,
        active: body.active === false || body.active === 0 ? 0 : 1,
        verification_status: verStatus,
        created_at: nowIso,
      };
      const result = { ok: true, alias };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_product_aliases (
            id, canonical_id, alias_text, normalized_alias_text, normalized_token_key,
            locale, source_kind, active, verification_status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(canonical_id, normalized_alias_text) DO UPDATE SET
            alias_text = excluded.alias_text,
            normalized_token_key = excluded.normalized_token_key,
            active = excluded.active,
            verification_status = excluded.verification_status,
            updated_at = excluded.updated_at`
        ).bind(
          alias.id,
          alias.canonical_id,
          alias.alias_text,
          alias.normalized_alias_text,
          alias.normalized_token_key,
          alias.locale,
          alias.source_kind,
          alias.active,
          alias.verification_status,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_product_aliases', alias.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    router.get('/api/v2/canonical-catalog/synonyms', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const readScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', readScope === '__consolidated__' ? undefined : readScope);
      const res = await env.DB.prepare(
        `SELECT * FROM canonical_token_synonyms
         ORDER BY active DESC, synonym_type ASC, source_term ASC
         LIMIT 150`
      ).all<CanonicalTokenSynonym>();
      return jsonResponse({ ok: true, synonyms: res.results || [] });
    });

    router.post('/api/v2/canonical-catalog/synonyms', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      requirePermission(ctx, 'admin.catalog');
      const body = await readJsonBody(request);
      const businessId = resolvePlatformTargetBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const synType = body.synonym_type === 'PHRASE' ? 'PHRASE' : 'TOKEN';
      const sourceTerm = normalizeAliasPhrase(cleanText(body.source_term, 80));
      const targetTerm = normalizeAliasPhrase(cleanText(body.target_term, 80));
      if (!sourceTerm || !targetTerm) {
        throw new GuardError(400, 'INVALID_SYNONYM', 'source_term and target_term are required.');
      }
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const id = cleanText(body.id, 64) || nextId('csyn');
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      const synonym: CanonicalTokenSynonym = {
        id,
        synonym_type: synType,
        source_term: sourceTerm,
        target_term: targetTerm,
        locale: cleanText(body.locale, 16) || 'en-KE',
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verStatus,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 200),
      };
      const result = { ok: true, synonym };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_token_synonyms (
            id, synonym_type, source_term, target_term, locale,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(synonym_type, source_term, effective_from) DO UPDATE SET
            target_term = excluded.target_term,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          synonym.id,
          synonym.synonym_type,
          synonym.source_term,
          synonym.target_term,
          synonym.locale,
          synonym.effective_from,
          synonym.effective_to,
          synonym.verification_status,
          synonym.active,
          synonym.notes ?? null,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_token_synonyms', synonym.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 6. Seller / Partner Identifier Mapping (preserves seller original_description; auto-routes unmatched to moderation queue)
    router.get('/api/v2/canonical-catalog/seller-mappings', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchId);
      const limit = Math.min(120, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '60', 10) || 60));

      const res = branchId
        ? await env.DB.prepare(
            `SELECT * FROM canonical_seller_mappings
             WHERE business_id = ? AND branch_id = ?
             ORDER BY updated_at DESC
             LIMIT ?`
          )
            .bind(businessId, branchId, limit)
            .all<RawSellerMappingRow>()
        : await env.DB.prepare(
            `SELECT * FROM canonical_seller_mappings
             WHERE business_id = ?
             ORDER BY updated_at DESC
             LIMIT ?`
          )
            .bind(businessId, limit)
            .all<RawSellerMappingRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        mappings: (res.results || []).map(hydrateSellerMappingRow),
      });
    });

    router.post('/api/v2/canonical-catalog/seller-mappings', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const listingType = String(body.listing_type || 'direct_vendor').trim() as CommerceListingType;
      const idType = String(body.seller_identifier_type || 'SKU_CODE').trim().toUpperCase() as SellerIdentifierType;
      const sellerIdentifier = cleanText(body.seller_identifier, 120);
      const originalDescription = cleanText(body.original_description, 240);

      if (!VALID_LISTING_TYPES.has(listingType)) {
        throw new GuardError(400, 'INVALID_LISTING_TYPE', 'listing_type must be direct_vendor, partner, or affiliate.');
      }
      if (!VALID_ID_TYPES.has(idType) || !sellerIdentifier || !originalDescription) {
        throw new GuardError(
          400,
          'INVALID_SELLER_MAPPING',
          'seller_identifier_type, seller_identifier, and original_description are required.'
        );
      }

      const partnerCode = cleanText(body.partner_code, 64);
      const originalBrand = cleanText(body.original_brand, 80);
      const originalUnit = cleanText(body.original_unit, 32);
      const originalSpecs = cleanText(body.original_specs, 200);
      const rawGtin = cleanText(body.gtin || body.original_gtin, 32);
      const gtinCheck = rawGtin ? validateAndNormalizeGtin(rawGtin) : null;
      if (rawGtin && !gtinCheck?.valid) {
        throw new GuardError(400, 'INVALID_GTIN', gtinCheck?.reason || 'Invalid GTIN check digit.');
      }
      const cleanGtin = gtinCheck?.valid ? gtinCheck.gtin : null;
      const unitPriceMinor = Math.max(0, Math.trunc(Number(body.unit_price_minor ?? 0) || 0));
      const categoryHint = cleanText(body.category_hint, 64);
      const preferredCanonicalId = cleanText(body.canonical_id, 64);
      const existingMapping = await env.DB.prepare(
        `SELECT * FROM canonical_seller_mappings
         WHERE business_id = ? AND listing_type = ? AND seller_identifier_type = ? AND seller_identifier = ?
         LIMIT 1`
      )
        .bind(businessId, listingType, idType, sellerIdentifier)
        .first<RawSellerMappingRow>();
      if (existingMapping && existingMapping.branch_id !== branchId) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'A seller mapping owned by another branch cannot be modified.'
        );
      }
      const targetCat = preferredCanonicalId
        ? await env.DB.prepare('SELECT * FROM canonical_catalog WHERE id = ? LIMIT 1')
            .bind(preferredCanonicalId)
            .first<RawCanonicalCatalogRow>()
        : null;
      if (preferredCanonicalId && !targetCat) {
        throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Target canonical_id not found.');
      }
      const idempotencyKey = await scopeCanonicalCatalogIdempotencyKey(
        rawIdempotencyKey,
        businessId,
        branchId,
        'seller-mapping:upsert',
        `${listingType}:${idType}:${sellerIdentifier}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const nowIso = new Date().toISOString();

      const synonyms = await loadActiveSynonymsBounded(env.DB);
      const normKey = buildSynonymAwareCanonicalKey({
        name: originalDescription,
        brand: originalBrand,
        unit: originalUnit,
        synonyms,
      });
      const normPhrase = normalizeAliasPhrase(originalDescription);

      const [existingRows, candData] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM canonical_seller_mappings
           WHERE business_id = ? AND branch_id = ? AND listing_type = ?
             AND seller_identifier_type = ? AND seller_identifier = ?
           LIMIT 1`
        )
          .bind(businessId, branchId, listingType, idType, sellerIdentifier)
          .all<RawSellerMappingRow>(),
        loadBoundedCandidatesForResolution(env.DB, {
          cleanGtin,
          normPhrase,
          normTokenKey: normKey,
          tokens: normKey ? normKey.split('|') : [],
        }),
      ]);

      // Allow explicit linking to an existing canonical_id if caller verified and provided it
      if (preferredCanonicalId) {
        const mapId = existingRows.results?.[0]?.id || nextId('cmap');
        const provenance = normalizeSourceProvenance(
          { source_system: partnerCode || listingType, verified_by: effectiveActorUid(ctx) },
          listingType
        );
        const mapping: CanonicalSellerMapping = {
          id: mapId,
          business_id: businessId,
          branch_id: branchId,
          listing_type: listingType,
          partner_code: partnerCode,
          seller_identifier_type: idType,
          seller_identifier: sellerIdentifier,
          canonical_id: preferredCanonicalId,
          original_description: originalDescription,
          original_brand: originalBrand,
          original_unit: originalUnit,
          original_gtin: cleanGtin,
          original_specs: originalSpecs,
          normalized_token_key: normKey,
          mapping_status: 'ACTIVE',
          match_method: 'MANUAL',
          confidence_bps: 10000,
          source_provenance: provenance,
          created_at: existingRows.results?.[0]?.created_at || nowIso,
          updated_at: nowIso,
        };
        const result = { ok: true, status: 'MAPPED', mapping };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO canonical_seller_mappings (
              id, business_id, branch_id, listing_type, partner_code, seller_identifier_type, seller_identifier,
              canonical_id, original_description, original_brand, original_unit, original_gtin, original_specs,
              normalized_token_key, mapping_status, match_method, confidence_bps, source_provenance_json,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'MANUAL', 10000, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, listing_type, seller_identifier_type, seller_identifier) DO UPDATE SET
              canonical_id = excluded.canonical_id,
              original_description = excluded.original_description,
              original_brand = excluded.original_brand,
              original_unit = excluded.original_unit,
              original_gtin = excluded.original_gtin,
              original_specs = excluded.original_specs,
              normalized_token_key = excluded.normalized_token_key,
              mapping_status = 'ACTIVE',
              match_method = 'MANUAL',
              confidence_bps = 10000,
              updated_at = excluded.updated_at
            WHERE canonical_seller_mappings.branch_id = excluded.branch_id`
          ).bind(
            mapping.id,
            businessId,
            branchId,
            listingType,
            partnerCode,
            idType,
            sellerIdentifier,
            preferredCanonicalId,
            originalDescription,
            originalBrand,
            originalUnit,
            cleanGtin,
            originalSpecs,
            normKey,
            JSON.stringify(provenance),
            idempotencyKey,
            effectiveActorUid(ctx),
            mapping.created_at,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_seller_mappings', mapping.id, result, nowIso),
        ]);
        return jsonResponse(result, 201);
      }

      const existingMappings = (existingRows.results || []).map(hydrateSellerMappingRow);
      const resolution = resolveItemToCanonicalCatalog({
        input: {
          description: originalDescription,
          brand: originalBrand,
          unit: originalUnit,
          gtin: cleanGtin,
          seller_identifier: sellerIdentifier,
          seller_identifier_type: idType,
          listing_type: listingType,
        },
        catalogItems: candData.catalogItems,
        aliases: candData.aliases,
        synonyms,
        existingMappings,
      });

      if (resolution.matched && resolution.canonical_id) {
        const mapId = existingMappings[0]?.id || nextId('cmap');
        const provenance = normalizeSourceProvenance(
          {
            source_system: partnerCode || listingType,
            confidence_bps: resolution.confidence_bps,
          },
          listingType
        );
        const matchMethod =
          resolution.match_method === 'EXACT_GTIN' ||
          resolution.match_method === 'EXACT_ALIAS' ||
          resolution.match_method === 'SYNONYM_TOKEN'
            ? resolution.match_method
            : 'MODERATOR_APPROVED';
        const mapping: CanonicalSellerMapping = {
          id: mapId,
          business_id: businessId,
          branch_id: branchId,
          listing_type: listingType,
          partner_code: partnerCode,
          seller_identifier_type: idType,
          seller_identifier: sellerIdentifier,
          canonical_id: resolution.canonical_id,
          original_description: originalDescription,
          original_brand: originalBrand,
          original_unit: originalUnit,
          original_gtin: cleanGtin,
          original_specs: originalSpecs,
          normalized_token_key: resolution.normalized_token_key,
          mapping_status: 'ACTIVE',
          match_method: matchMethod,
          confidence_bps: resolution.confidence_bps,
          source_provenance: provenance,
          created_at: existingMappings[0]?.created_at || nowIso,
          updated_at: nowIso,
        };
        const result = { ok: true, status: 'MAPPED', mapping, resolution };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO canonical_seller_mappings (
              id, business_id, branch_id, listing_type, partner_code, seller_identifier_type, seller_identifier,
              canonical_id, original_description, original_brand, original_unit, original_gtin, original_specs,
              normalized_token_key, mapping_status, match_method, confidence_bps, source_provenance_json,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, listing_type, seller_identifier_type, seller_identifier) DO UPDATE SET
              canonical_id = excluded.canonical_id,
              original_description = excluded.original_description,
              original_brand = excluded.original_brand,
              original_unit = excluded.original_unit,
              original_gtin = excluded.original_gtin,
              original_specs = excluded.original_specs,
              normalized_token_key = excluded.normalized_token_key,
              mapping_status = 'ACTIVE',
              match_method = excluded.match_method,
              confidence_bps = excluded.confidence_bps,
              updated_at = excluded.updated_at`
          ).bind(
            mapping.id,
            businessId,
            branchId,
            listingType,
            partnerCode,
            idType,
            sellerIdentifier,
            resolution.canonical_id,
            originalDescription,
            originalBrand,
            originalUnit,
            cleanGtin,
            originalSpecs,
            resolution.normalized_token_key,
            matchMethod,
            resolution.confidence_bps,
            JSON.stringify(provenance),
            idempotencyKey,
            effectiveActorUid(ctx),
            mapping.created_at,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_seller_mappings', mapping.id, result, nowIso),
        ]);
        return jsonResponse(result, 201);
      }

      // Unmatched: enqueue into moderation queue with ranked suggested matches, preserving original_description
      const queueId = nextId('cmod');
      const top = resolution.suggested_matches[0] || null;
      const queueItem: CanonicalModerationQueueItem = {
        id: queueId,
        business_id: businessId,
        branch_id: branchId,
        listing_type: listingType,
        partner_code: partnerCode,
        seller_identifier_type: idType,
        seller_identifier: sellerIdentifier,
        original_description: originalDescription,
        original_brand: originalBrand,
        original_unit: originalUnit,
        extracted_gtin: cleanGtin,
        category_hint: categoryHint,
        unit_price_minor: unitPriceMinor,
        normalized_token_key: resolution.normalized_token_key,
        suggested_matches: resolution.suggested_matches,
        top_candidate_canonical_id: top?.canonical_id || null,
        top_candidate_score_bps: top?.score_bps || 0,
        status: 'PENDING',
        resolved_canonical_id: null,
        resolution_note: null,
        create_alias_on_approve: true,
        submitted_by: effectiveActorUid(ctx),
        reviewed_by: null,
        reviewed_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, status: 'QUEUED_FOR_MODERATION', queue_item: queueItem, resolution };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO canonical_moderation_queue (
            id, business_id, branch_id, listing_type, partner_code, seller_identifier_type, seller_identifier,
            original_description, original_brand, original_unit, extracted_gtin, category_hint, unit_price_minor,
            normalized_token_key, suggested_matches_json, top_candidate_canonical_id, top_candidate_score_bps,
            status, create_alias_on_approve, submitted_by, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 1, ?, ?, ?, ?)`
        ).bind(
          queueItem.id,
          businessId,
          branchId,
          listingType,
          partnerCode,
          idType,
          sellerIdentifier,
          originalDescription,
          originalBrand,
          originalUnit,
          cleanGtin,
          categoryHint,
          unitPriceMinor,
          resolution.normalized_token_key,
          JSON.stringify(resolution.suggested_matches),
          queueItem.top_candidate_canonical_id,
          queueItem.top_candidate_score_bps,
          effectiveActorUid(ctx),
          idempotencyKey,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'canonical_moderation_queue', queueItem.id, result, nowIso),
      ]);

      return jsonResponse(result, 202);
    });

    // 7. Moderation Queue Read & Resolution
    router.get('/api/v2/canonical-catalog/moderation-queue', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBiz = url.searchParams.get('business_id');
      const status = (cleanText(url.searchParams.get('status'), 24) || 'PENDING').toUpperCase();
      const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '50', 10) || 50));

      if (!ctx.is_platform_admin) {
        const businessId = resolveBusinessId(ctx, requestedBiz);
        const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
        requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
        const branchClause = branchScope === '__consolidated__' ? '' : ' AND branch_id = ?';
        const binds: unknown[] = [businessId, status, status];
        if (branchScope !== '__consolidated__') binds.push(branchScope);
        binds.push(limit);
        const res = await env.DB.prepare(
          `SELECT * FROM canonical_moderation_queue
           WHERE business_id = ? AND (? = 'ALL' OR status = ?)${branchClause}
           ORDER BY created_at DESC
           LIMIT ?`
        )
          .bind(...binds)
          .all<RawModerationQueueRow>();
        return jsonResponse({
          ok: true,
          business_id: businessId,
          branch_id: branchScope,
          queue: (res.results || []).map(hydrateQueueRow),
        });
      }

      requirePermission(ctx, 'sales.read');
      const requestedBranch = cleanText(url.searchParams.get('branch_id'), 48);
      const where: string[] = ["(? = 'ALL' OR status = ?)"];
      const binds: unknown[] = [status, status];
      if (requestedBiz) {
        where.unshift('business_id = ?');
        binds.unshift(requestedBiz.trim());
      }
      if (requestedBranch) {
        where.push('branch_id = ?');
        binds.push(requestedBranch);
      }
      binds.push(limit);
      const res = await env.DB.prepare(
        `SELECT * FROM canonical_moderation_queue
         WHERE ${where.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`
      ).bind(...binds).all<RawModerationQueueRow>();

      return jsonResponse({
        ok: true,
        queue: (res.results || []).map(hydrateQueueRow),
      });
    });

    router.post('/api/v2/canonical-catalog/moderation-queue/:id/resolve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      requirePermission(ctx, 'admin.catalog');
      const body = await readJsonBody(request);
      const idempotencyBiz = resolvePlatformTargetBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, idempotencyBiz, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const qRow = await env.DB.prepare(
        'SELECT * FROM canonical_moderation_queue WHERE id = ? LIMIT 1'
      )
        .bind(params.id)
        .first<RawModerationQueueRow>();
      if (!qRow) {
        throw new GuardError(404, 'QUEUE_ITEM_NOT_FOUND', 'Moderation queue item not found.');
      }
      if (qRow.status !== 'PENDING') {
        throw new GuardError(409, 'ALREADY_RESOLVED', `Queue item is already '${qRow.status}'.`);
      }

      const action = String(body.action || '').trim().toUpperCase();
      if (action !== 'APPROVE_LINK' && action !== 'PROMOTE_NEW' && action !== 'REJECT') {
        throw new GuardError(400, 'INVALID_ACTION', 'action must be APPROVE_LINK, PROMOTE_NEW, or REJECT.');
      }

      const nowIso = new Date().toISOString();
      const resolutionNote = cleanText(body.resolution_note, 240);
      const stmts: D1Statement[] = [];
      let resolvedCanonicalId: string | null = null;
      let createdMappingId: string | null = null;
      let nextStatus: CanonicalModerationQueueItem['status'] = 'REJECTED';

      if (action === 'APPROVE_LINK') {
        const targetCanonicalId = cleanText(body.canonical_id, 64) || qRow.top_candidate_canonical_id;
        if (!targetCanonicalId) {
          throw new GuardError(400, 'MISSING_CANONICAL_ID', 'canonical_id is required to APPROVE_LINK.');
        }
        const targetCat = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
          .bind(targetCanonicalId)
          .first<{ id: string }>();
        if (!targetCat) {
          throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Target canonical_id not found.');
        }

        resolvedCanonicalId = targetCanonicalId;
        nextStatus = 'APPROVED_LINKED';
        createdMappingId = nextId('cmap');
        const provenance = normalizeSourceProvenance(
          {
            source_system: qRow.partner_code || qRow.listing_type,
            source_ref: qRow.id,
            verified_by: effectiveActorUid(ctx),
            confidence_bps: 10000,
          },
          qRow.listing_type
        );

        stmts.push(
          env.DB.prepare(
            `INSERT INTO canonical_seller_mappings (
              id, business_id, branch_id, listing_type, partner_code, seller_identifier_type, seller_identifier,
              canonical_id, original_description, original_brand, original_unit, original_gtin,
              normalized_token_key, mapping_status, match_method, confidence_bps, source_provenance_json,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'MODERATOR_APPROVED', 10000, ?, ?, ?, ?)
            ON CONFLICT(business_id, listing_type, seller_identifier_type, seller_identifier) DO UPDATE SET
              canonical_id = excluded.canonical_id,
              original_description = excluded.original_description,
              mapping_status = 'ACTIVE',
              match_method = 'MODERATOR_APPROVED',
              confidence_bps = 10000,
              updated_at = excluded.updated_at`
          ).bind(
            createdMappingId,
            qRow.business_id,
            qRow.branch_id,
            qRow.listing_type,
            qRow.partner_code,
            qRow.seller_identifier_type,
            qRow.seller_identifier,
            resolvedCanonicalId,
            qRow.original_description,
            qRow.original_brand,
            qRow.original_unit,
            qRow.extracted_gtin,
            qRow.normalized_token_key,
            JSON.stringify(provenance),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          )
        );

        const createAlias = body.create_alias !== false && qRow.create_alias_on_approve === 1;
        if (createAlias) {
          const synonyms = await loadActiveSynonymsBounded(env.DB);
          const normAlias = normalizeAliasPhrase(qRow.original_description);
          const normKey = buildSynonymAwareCanonicalKey({
            name: qRow.original_description,
            synonyms,
          });
          stmts.push(
            env.DB.prepare(
              `INSERT INTO canonical_product_aliases (
                id, canonical_id, alias_text, normalized_alias_text, normalized_token_key,
                locale, source_kind, active, verification_status, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'en-KE', 'MODERATION_APPROVED', 1, 'VERIFIED', ?, ?, ?)
              ON CONFLICT(canonical_id, normalized_alias_text) DO UPDATE SET
                normalized_token_key = excluded.normalized_token_key,
                active = 1,
                updated_at = excluded.updated_at`
            ).bind(
              nextId('calias'),
              resolvedCanonicalId,
              qRow.original_description,
              normAlias,
              normKey || qRow.normalized_token_key || normAlias,
              effectiveActorUid(ctx),
              nowIso,
              nowIso
            )
          );
        }
      } else if (action === 'PROMOTE_NEW') {
        const standardName = cleanText(body.standard_name, 160) || qRow.original_description;
        const brand = cleanText(body.brand, 80) ?? qRow.original_brand;
        const manufacturer = cleanText(body.manufacturer, 100);
        const unitOfMeasure = cleanText(body.unit_of_measure, 32) || qRow.original_unit || 'unit';
        const department = cleanText(body.department, 64) || qRow.category_hint || 'Pantry & Kitchen';
        const regulatoryClassCode = (cleanText(body.regulatory_class_code, 64) || 'UNCLASSIFIED').toUpperCase();
        const rawGtin = cleanText(body.gtin, 32) || qRow.extracted_gtin;
        let cleanGtin: string | null = null;
        if (rawGtin) {
          const chk = validateAndNormalizeGtin(rawGtin);
          if (!chk.valid) {
            throw new GuardError(400, 'INVALID_GTIN', chk.reason || 'Invalid GTIN.');
          }
          cleanGtin = chk.gtin;
        }
        const synonyms = await loadActiveSynonymsBounded(env.DB);
        const canonicalKey = buildSynonymAwareCanonicalKey({
          name: standardName,
          brand,
          unit: unitOfMeasure,
          synonyms,
        });
        resolvedCanonicalId = nextId('canon');
        nextStatus = 'PROMOTED_NEW';
        createdMappingId = nextId('cmap');
        const provenance = normalizeSourceProvenance(
          {
            source_system: 'moderation_promotion',
            source_ref: qRow.id,
            verified_by: effectiveActorUid(ctx),
            confidence_bps: 10000,
          },
          'moderation_promotion'
        );
        const packaging = normalizePackagingHierarchy([], unitOfMeasure);
        const refPriceMinor = Math.max(0, Math.trunc(Number(body.ref_price_minor ?? qRow.unit_price_minor) || 0));

        stmts.push(
          env.DB.prepare(
            `INSERT INTO canonical_catalog (
              id, name, canonical_key, department, category, brand, unit, specs,
              ref_price, barcode, search_text, gtin, manufacturer, standard_name,
              attributes_json, packaging_hierarchy_json, unit_of_measure, regulatory_class_code,
              images_json, source_provenance_json, ref_price_minor, verification_status, status,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, '[]', ?, ?, 'NEEDS_VERIFICATION', 'ACTIVE', ?, ?)`
          ).bind(
            resolvedCanonicalId,
            standardName,
            canonicalKey || normalizeAliasPhrase(standardName),
            department,
            department,
            brand,
            unitOfMeasure,
            refPriceMinor / 100,
            cleanGtin,
            `${standardName} ${brand || ''} ${manufacturer || ''}`.trim(),
            cleanGtin,
            manufacturer,
            standardName,
            JSON.stringify(packaging),
            unitOfMeasure,
            regulatoryClassCode,
            JSON.stringify(provenance),
            refPriceMinor,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO canonical_product_aliases (
              id, canonical_id, alias_text, normalized_alias_text, normalized_token_key,
              locale, source_kind, active, verification_status, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'en-KE', 'MODERATION_APPROVED', 1, 'NEEDS_VERIFICATION', ?, ?, ?)`
          ).bind(
            nextId('calias'),
            resolvedCanonicalId,
            qRow.original_description,
            normalizeAliasPhrase(qRow.original_description),
            buildSynonymAwareCanonicalKey({ name: qRow.original_description, synonyms }) || canonicalKey,
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO canonical_seller_mappings (
              id, business_id, branch_id, listing_type, partner_code, seller_identifier_type, seller_identifier,
              canonical_id, original_description, original_brand, original_unit, original_gtin,
              normalized_token_key, mapping_status, match_method, confidence_bps, source_provenance_json,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'PROMOTED_NEW', 10000, ?, ?, ?, ?)`
          ).bind(
            createdMappingId,
            qRow.business_id,
            qRow.branch_id,
            qRow.listing_type,
            qRow.partner_code,
            qRow.seller_identifier_type,
            qRow.seller_identifier,
            resolvedCanonicalId,
            qRow.original_description,
            qRow.original_brand,
            qRow.original_unit,
            cleanGtin,
            qRow.normalized_token_key,
            JSON.stringify(provenance),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          )
        );
      } else {
        nextStatus = 'REJECTED';
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE canonical_moderation_queue
           SET status = ?,
               resolved_canonical_id = ?,
               resolution_note = ?,
               reviewed_by = ?,
               reviewed_at = ?,
               updated_at = ?
           WHERE id = ?`
        ).bind(
          nextStatus,
          resolvedCanonicalId,
          resolutionNote,
          effectiveActorUid(ctx),
          nowIso,
          nowIso,
          qRow.id
        )
      );

      const result = {
        ok: true,
        queue_id: qRow.id,
        status: nextStatus,
        resolved_canonical_id: resolvedCanonicalId,
        seller_mapping_id: createdMappingId,
        preserved_original_description: qRow.original_description,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, idempotencyBiz, idempotencyKey, 'canonical_moderation_queue', qRow.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 8. Commerce Network Listings (Three listing types: direct_vendor, partner, affiliate)
    router.get('/api/v2/canonical-catalog/listings', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchId);
      const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '60', 10) || 60));

      const res = branchId
        ? await env.DB.prepare(
            `SELECT * FROM commerce_network_listings
             WHERE business_id = ? AND branch_id = ?
             ORDER BY updated_at DESC
             LIMIT ?`
          )
            .bind(businessId, branchId, limit)
            .all<RawNetworkListingRow>()
        : await env.DB.prepare(
            `SELECT * FROM commerce_network_listings
             WHERE business_id = ?
             ORDER BY updated_at DESC
             LIMIT ?`
          )
            .bind(businessId, limit)
            .all<RawNetworkListingRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        listings: (res.results || []).map((r) => presentNetworkOffer(r)),
      });
    });

    router.post('/api/v2/canonical-catalog/listings', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const canonicalId = cleanText(body.canonical_id, 64);
      const sellerIdentifier = cleanText(body.seller_identifier, 120);
      const sellerDescription = cleanText(body.seller_description, 240);
      const shopName = cleanText(body.shop_name, 120) || `${ctx.username}`;
      if (!canonicalId || !sellerIdentifier || !sellerDescription) {
        throw new GuardError(
          400,
          'INVALID_NETWORK_LISTING',
          'canonical_id, seller_identifier, and seller_description are required.'
        );
      }

      const catExists = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
        .bind(canonicalId)
        .first<{ id: string }>();
      if (!catExists) {
        throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');
      }

      const sellerMappingId = cleanText(body.seller_mapping_id, 64);
      if (sellerMappingId) {
        const sellerMapping = await env.DB.prepare(
          `SELECT business_id, branch_id FROM canonical_seller_mappings WHERE id = ? LIMIT 1`
        ).bind(sellerMappingId).first<{ business_id: string; branch_id: string }>();
        if (!sellerMapping || sellerMapping.business_id !== businessId) {
          throw new GuardError(404, 'SELLER_MAPPING_NOT_FOUND', 'Seller mapping does not exist for this business.');
        }
        if (sellerMapping.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Seller mapping belongs to another branch.');
        }
      }

      const id = cleanText(body.id, 64) || nextId('nlst');
      const existingListing = await env.DB.prepare(
        `SELECT business_id, branch_id FROM commerce_network_listings WHERE id = ? LIMIT 1`
      ).bind(id).first<{ business_id: string; branch_id: string }>();
      if (existingListing && existingListing.business_id !== businessId) {
        throw new GuardError(404, 'LISTING_NOT_FOUND', 'Listing does not exist for this business.');
      }
      if (existingListing && existingListing.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'A listing owned by another branch cannot be modified.');
      }

      const idempotencyKey = await scopeCanonicalCatalogIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'listing:upsert', cleanText(body.id, 64) || ''
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      let validated: ReturnType<typeof buildValidatedNetworkListing>;
      try {
        validated = buildValidatedNetworkListing({
          business_id: businessId,
          branch_id: branchId,
          canonical_id: canonicalId,
          seller_mapping_id: sellerMappingId,
          listing_type: String(body.listing_type || 'direct_vendor').trim() as CommerceListingType,
          partner_code: cleanText(body.partner_code, 64),
          seller_identifier: sellerIdentifier,
          seller_description: sellerDescription,
          shop_name: shopName,
          county: cleanText(body.county, 64),
          town: cleanText(body.town, 64),
          currency: cleanText(body.currency, 8) || 'KES',
          price_minor: Math.trunc(Number(body.price_minor ?? 0)),
          promo_price_minor:
            body.promo_price_minor !== undefined && body.promo_price_minor !== null
              ? Math.trunc(Number(body.promo_price_minor))
              : null,
          reported_available_qty:
            body.reported_available_qty !== undefined && body.reported_available_qty !== null
              ? Number(body.reported_available_qty)
              : null,
          external_offer_url: cleanText(body.external_offer_url, 512),
        });
      } catch (err) {
        handleDomainErr(err);
      }

      const partnerCode = cleanText(body.partner_code, 64);
      const county = cleanText(body.county, 64);
      const town = cleanText(body.town, 64);
      const currency = cleanText(body.currency, 8) || 'KES';
      const status =
        body.status === 'PAUSED' || body.status === 'ARCHIVED' ? body.status : 'ACTIVE';
      const attrsJson =
        body.attributes && typeof body.attributes === 'object' && !Array.isArray(body.attributes)
          ? JSON.stringify(body.attributes)
          : '{}';
      const nowIso = new Date().toISOString();

      const offer = presentNetworkOffer({
        id,
        business_id: businessId,
        branch_id: branchId,
        canonical_id: canonicalId,
        seller_mapping_id: sellerMappingId,
        listing_type: validated.listing_type,
        partner_code: partnerCode,
        seller_identifier: sellerIdentifier,
        seller_description: sellerDescription,
        shop_name: shopName,
        county,
        town,
        currency,
        price_minor: validated.price_minor,
        promo_price_minor: validated.promo_price_minor,
        reported_available_qty: validated.reported_available_qty,
        external_offer_url: validated.external_offer_url,
        disclosure_text: validated.disclosure_text,
        status,
        updated_at: nowIso,
      });

      const result = { ok: true, listing: offer };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO commerce_network_listings (
            id, business_id, branch_id, canonical_id, seller_mapping_id, listing_type,
            partner_code, seller_identifier, seller_description, shop_name, county, town,
            currency, price_minor, promo_price_minor, platform_controlled_stock, stock_control_mode,
            reported_available_qty, external_offer_url, disclosure_text, attributes_json, status,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            canonical_id = excluded.canonical_id,
            seller_mapping_id = excluded.seller_mapping_id,
            listing_type = excluded.listing_type,
            partner_code = excluded.partner_code,
            seller_description = excluded.seller_description,
            shop_name = excluded.shop_name,
            county = excluded.county,
            town = excluded.town,
            price_minor = excluded.price_minor,
            promo_price_minor = excluded.promo_price_minor,
            platform_controlled_stock = excluded.platform_controlled_stock,
            stock_control_mode = excluded.stock_control_mode,
            reported_available_qty = excluded.reported_available_qty,
            external_offer_url = excluded.external_offer_url,
            disclosure_text = excluded.disclosure_text,
            attributes_json = excluded.attributes_json,
            status = excluded.status,
            updated_at = excluded.updated_at
          WHERE commerce_network_listings.business_id = excluded.business_id
            AND commerce_network_listings.branch_id = excluded.branch_id`
        ).bind(
          id,
          businessId,
          branchId,
          canonicalId,
          sellerMappingId,
          validated.listing_type,
          partnerCode,
          sellerIdentifier,
          sellerDescription,
          shopName,
          county,
          town,
          currency,
          validated.price_minor,
          validated.promo_price_minor,
          validated.platform_controlled_stock,
          validated.stock_control_mode,
          validated.reported_available_qty,
          validated.external_offer_url,
          validated.disclosure_text,
          attrsJson,
          status,
          idempotencyKey,
          effectiveActorUid(ctx),
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'commerce_network_listings', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });
  },
};
