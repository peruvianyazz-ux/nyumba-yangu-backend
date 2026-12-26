import {
  buildValidatedNetworkListing,
  normalizeCanonicalImages,
  normalizePackagingHierarchy,
  normalizeSourceProvenance,
  parseJsonArraySafe,
  parseJsonObjectSafe,
  resolveItemToCanonicalCatalog,
  validateAndNormalizeGtin,
} from '../../../src/shared/canonicalCatalog/engine.ts';
import { resolveSecretWithKvFallback } from '../../../src/shared/runtimeEnv.ts';
import type {
  CanonicalCatalogItem,
  CanonicalProductAlias,
  CanonicalSellerMapping,
  CanonicalTokenSynonym,
} from '../../../src/shared/canonicalCatalog/types.ts';
import type { CoaAccountPostable, PostingJournalInput } from '../../../src/shared/accounting/posting.ts';
import {
  attributeConversionToClick,
  buildPartnerAccrualJournalData,
  buildPartnerDeepLink,
  buildPartnerReversalJournalData,
  calculatePartnerCommissionMinor,
  computePartnerConversionReversal,
  constantTimeEqualHex,
  hmacSha256Hex,
  resolveEffectivePartnerCommissionSchedule,
  resolveEffectivePartnerRulesConfig,
  signClickPayload,
} from '../../../src/shared/partnerAffiliate/engine.ts';
import {
  MAX_FEED_PAYLOAD_BYTES,
  parsePartnerCatalogFeed,
  parsePartnerConversionReport,
  PartnerFeedValidationError,
  validateSafeExternalUrl,
} from '../../../src/shared/partnerAffiliate/feedParsers.ts';
import type {
  ParsedPartnerFeedItem,
  PartnerCatalogItemRecord,
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerFeedFormat,
  PartnerFeedRunRecord,
  PartnerListingType,
  PartnerRecord,
  PartnerRuleRecord,
  PartnerSettlementChannel,
  PartnerStatus,
  ResolvedPartnerConfig,
} from '../../../src/shared/partnerAffiliate/types.ts';
import { sha256HexBytes } from '../../../src/shared/storage/service.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { Env } from '../../index.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import { WorkerStorageService } from '../storage/service.ts';
import { GuardError } from '../_shared/guards.ts';
import {
  cleanText,
  nextId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

const MAX_REMOTE_IMAGE_BYTES = 1_500_000;
const MAX_MODERATION_CATALOG_SCAN = 80;

interface RawPartnerDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  partner_code: string;
  name: string;
  listing_type: PartnerListingType;
  status: PartnerStatus;
  feed_format: PartnerFeedFormat;
  feed_url: string | null;
  feed_auth_header: string | null;
  sync_interval_minutes: number;
  freshness_ttl_minutes: number;
  retention_window_days: number;
  deep_link_base_url: string | null;
  postback_secret_hash: string | null;
  settlement_currency: string;
  settlement_channel: PartnerSettlementChannel;
  last_feed_sync_at: string | null;
  last_feed_status: string | null;
  last_feed_error: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface RawCanonicalRow {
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

export function hydratePartnerRow(row: RawPartnerDbRow): PartnerRecord {
  return {
    id: row.id,
    business_id: row.business_id,
    branch_id: row.branch_id,
    partner_code: row.partner_code,
    name: row.name,
    listing_type: row.listing_type,
    status: row.status,
    feed_format: row.feed_format,
    feed_url: row.feed_url,
    has_feed_auth: Boolean(row.feed_auth_header),
    has_postback_secret: Boolean(row.postback_secret_hash),
    sync_interval_minutes: Number(row.sync_interval_minutes || 60),
    freshness_ttl_minutes: Number(row.freshness_ttl_minutes || 180),
    retention_window_days: Number(row.retention_window_days || 30),
    deep_link_base_url: row.deep_link_base_url,
    settlement_currency: row.settlement_currency || 'KES',
    settlement_channel: row.settlement_channel || 'mpesa',
    last_feed_sync_at: row.last_feed_sync_at,
    last_feed_status: row.last_feed_status,
    last_feed_error: row.last_feed_error,
    notes: row.notes,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function sha256HexString(raw: string): Promise<string> {
  return sha256HexBytes(new TextEncoder().encode(raw));
}

export async function buildPartnerFeedItemIdempotencyKeys(
  partnerId: string,
  businessId: string,
  branchId: string,
  requestKey: string,
  externalItemId: string
): Promise<{ seller: string; listing: string; moderation: string }> {
  const digest = (await sha256HexString(
    JSON.stringify([partnerId, businessId, branchId, requestKey, externalItemId])
  )).slice(0, 32);
  return {
    seller: `pfi:seller:${digest}`,
    listing: `pfi:listing:${digest}`,
    moderation: `pfi:moderation:${digest}`,
  };
}

export async function resolvePartnerSigningSecret(env: Env): Promise<string> {
  const kvKey = 'sys:partner_click_hmac_key';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'PARTNER_CLICK_SECRET', value: env.PARTNER_CLICK_SECRET },
      { name: 'R2_SIGNING_SECRET', value: env.R2_SIGNING_SECRET },
      { name: 'MAZE_LICENSE_SECRET', value: env.MAZE_LICENSE_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'PARTNER_CLICK_SECRET',
    input: env,
    readExisting: async () => {
      const existing = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return existing?.v;
    },
    generateAndStore: async () => {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const generated = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run()
        .catch(() => undefined);
      const stored = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return stored?.v || generated;
    },
  });
}

export async function loadEffectivePartnerConfig(
  db: Env['DB'],
  businessId: string,
  branchId = 'main',
  asOfDate = todayIsoDate()
): Promise<{ rules: PartnerRuleRecord[]; config: ResolvedPartnerConfig }> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, notes
       FROM partner_rules
       WHERE business_id IN (?, '*')
         AND branch_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(businessId, branchId)
    .all<PartnerRuleRecord>()
    .catch(() => ({ results: [] as PartnerRuleRecord[] }));

  const rules = res.results || [];
  const config = resolveEffectivePartnerRulesConfig(rules, {
    business_id: businessId,
    branch_id: branchId,
    as_of_date: asOfDate,
  });
  return { rules, config };
}

export async function ensurePartnerAffiliateCoa(
  db: Env['DB'],
  businessId: string,
  nowIso = new Date().toISOString()
): Promise<CoaAccountPostable[]> {
  const coa = await ensureBusinessCoa(db, businessId);
  const has4045 = coa.some((c) => c.account_code === '4045' && c.active && c.is_postable);
  if (!has4045) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, '4045', 'Affiliate Commission Revenue', 'REVENUE', 'CREDIT', 'CREDIT', '4005', 3, 'affiliate_revenue', 'affiliate', 1, 1, 1, ?)`
      )
      .bind(businessId, nowIso)
      .run()
      .catch(() => undefined);
    return ensureBusinessCoa(db, businessId);
  }
  return coa;
}

export async function postPartnerJournalSafe(
  db: Env['DB'],
  opts: {
    businessId: string;
    postingInput: PostingJournalInput;
    idempotencyKey: string;
    extraStatements?: D1Statement[];
    nowIso?: string;
  }
): Promise<string> {
  const existing = await db
    .prepare('SELECT id FROM journal_entries WHERE business_id = ? AND idempotency_key = ? LIMIT 1')
    .bind(opts.businessId, opts.idempotencyKey)
    .first<{ id: string }>()
    .catch(() => null);

  if (existing?.id) {
    if (opts.extraStatements && opts.extraStatements.length > 0) {
      await runBatches(db, opts.extraStatements);
    }
    return existing.id;
  }

  const coa = await ensurePartnerAffiliateCoa(db, opts.businessId, opts.nowIso);
  const posted = await postJournal(db, opts.postingInput, opts.idempotencyKey, {
    coa,
    extraStatements: opts.extraStatements,
  });
  return posted.entry.id;
}

function hydrateCanonicalRow(r: RawCanonicalRow): CanonicalCatalogItem {
  const unit = r.unit_of_measure || r.unit || 'unit';
  const refPriceMinor =
    r.ref_price_minor !== undefined && r.ref_price_minor !== null
      ? Math.max(0, Math.round(Number(r.ref_price_minor)))
      : Math.max(0, Math.round(Number(r.ref_price || 0) * 100));
  return {
    id: r.id,
    name: r.name,
    standard_name: r.standard_name || r.name,
    canonical_key: r.canonical_key,
    department: r.department,
    category: r.category,
    brand: r.brand,
    manufacturer: r.manufacturer ?? null,
    unit,
    unit_of_measure: unit,
    specs: r.specs,
    gtin: r.gtin ?? r.barcode ?? null,
    barcode: r.barcode ?? r.gtin ?? null,
    ref_price_minor: refPriceMinor,
    attributes: parseJsonObjectSafe<Record<string, string | number | boolean>>(
      r.attributes_json,
      {}
    ),
    packaging_hierarchy: normalizePackagingHierarchy(
      parseJsonArraySafe(r.packaging_hierarchy_json, []),
      unit
    ),
    regulatory_class_code: r.regulatory_class_code || 'UNCLASSIFIED',
    images: normalizeCanonicalImages(parseJsonArraySafe(r.images_json, [])),
    source_provenance: normalizeSourceProvenance(
      parseJsonObjectSafe(r.source_provenance_json, {}),
      'maze_admin'
    ),
    verification_status:
      r.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    status: r.status === 'DRAFT' || r.status === 'ARCHIVED' ? r.status : 'ACTIVE',
    store_hint: r.store_hint ?? null,
    county: r.county ?? null,
    created_at: r.created_at ?? null,
    updated_at: r.updated_at ?? null,
  };
}

async function loadBoundedCanonicalPoolForItems(
  db: Env['DB'],
  businessId: string,
  partnerCode: string,
  listingType: PartnerListingType,
  items: readonly ParsedPartnerFeedItem[]
): Promise<{
  catalogItems: CanonicalCatalogItem[];
  aliases: CanonicalProductAlias[];
  synonyms: CanonicalTokenSynonym[];
  existingMappings: CanonicalSellerMapping[];
}> {
  const gtins = Array.from(
    new Set(
      items
        .map((i) => validateAndNormalizeGtin(i.gtin).gtin)
        .filter((g): g is string => Boolean(g))
    )
  ).slice(0, 40);

  const [synRes, existingMapRes, activeCatRes, aliasRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, synonym_type, source_term, target_term, locale, effective_from, effective_to,
                verification_status, active, notes
         FROM canonical_token_synonyms
         WHERE active = 1
         ORDER BY effective_from DESC
         LIMIT 120`
      )
      .all<CanonicalTokenSynonym>()
      .catch(() => ({ results: [] as CanonicalTokenSynonym[] })),
    db
      .prepare(
        `SELECT * FROM canonical_seller_mappings
         WHERE business_id = ? AND listing_type = ? AND mapping_status = 'ACTIVE'
         ORDER BY updated_at DESC
         LIMIT 120`
      )
      .bind(businessId, listingType)
      .all<CanonicalSellerMapping>()
      .catch(() => ({ results: [] as CanonicalSellerMapping[] })),
    db
      .prepare(
        `SELECT * FROM canonical_catalog
         WHERE COALESCE(status, 'ACTIVE') != 'ARCHIVED'
         LIMIT ?`
      )
      .bind(MAX_MODERATION_CATALOG_SCAN)
      .all<RawCanonicalRow>()
      .catch(() => ({ results: [] as RawCanonicalRow[] })),
    db
      .prepare(
        `SELECT * FROM canonical_product_aliases
         WHERE active = 1
         LIMIT 120`
      )
      .all<CanonicalProductAlias>()
      .catch(() => ({ results: [] as CanonicalProductAlias[] })),
  ]);

  const catalogMap = new Map<string, CanonicalCatalogItem>();
  for (const r of activeCatRes.results || []) {
    catalogMap.set(r.id, hydrateCanonicalRow(r));
  }

  if (gtins.length > 0) {
    const ph = gtins.map(() => '?').join(', ');
    const gtinCat = await db
      .prepare(`SELECT * FROM canonical_catalog WHERE gtin IN (${ph}) OR barcode IN (${ph}) LIMIT 40`)
      .bind(...gtins, ...gtins)
      .all<RawCanonicalRow>()
      .catch(() => ({ results: [] as RawCanonicalRow[] }));
    for (const r of gtinCat.results || []) {
      catalogMap.set(r.id, hydrateCanonicalRow(r));
    }
  }

  const mappingsForPartner = (existingMapRes.results || []).filter(
    (m) => !m.partner_code || m.partner_code === partnerCode
  );

  return {
    catalogItems: Array.from(catalogMap.values()),
    aliases: aliasRes.results || [],
    synonyms: synRes.results || [],
    existingMappings: mappingsForPartner,
  };
}

export async function fetchBoundedExternalText(
  urlStr: string,
  opts?: { authHeader?: string | null; maxBytes?: number; timeoutMs?: number }
): Promise<string> {
  const safeUrl = validateSafeExternalUrl(urlStr);
  if (!safeUrl) {
    throw new GuardError(400, 'UNSAFE_FEED_URL', 'Feed URL failed SSRF/HTTP(S) safety validation.');
  }
  const controller = new AbortController();
  const timeoutMs = opts?.timeoutMs ?? 8_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = {
    Accept: 'application/json, text/csv, application/xml, text/xml, */*',
    'User-Agent': 'MazePartnerSync/1.0',
  };
  if (opts?.authHeader) {
    headers.Authorization = opts.authHeader;
  }

  try {
    const res = await fetch(safeUrl, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new GuardError(502, 'PARTNER_FEED_FETCH_FAILED', `Partner feed returned HTTP ${res.status}.`);
    }
    const maxBytes = opts?.maxBytes ?? MAX_FEED_PAYLOAD_BYTES;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new GuardError(
        413,
        'FEED_TOO_LARGE',
        `Partner feed exceeds maximum ${Math.round(maxBytes / 1024)}KB limit.`
      );
    }
    return new TextDecoder().decode(buf);
  } catch (err) {
    if (err instanceof GuardError) throw err;
    throw new GuardError(
      502,
      'PARTNER_FEED_FETCH_ERROR',
      err instanceof Error ? err.message : 'Unable to fetch remote partner feed.'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function getPartnerByIdScoped(
  db: Env['DB'],
  businessId: string,
  partnerId: string
): Promise<RawPartnerDbRow> {
  const row = await db
    .prepare('SELECT * FROM partners WHERE id = ? AND business_id = ? LIMIT 1')
    .bind(partnerId, businessId)
    .first<RawPartnerDbRow>();
  if (!row) {
    throw new GuardError(404, 'PARTNER_NOT_FOUND', `Partner '${partnerId}' not found for this business.`);
  }
  return row;
}

export async function ingestPartnerFeed(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  partner: RawPartnerDbRow;
  format?: PartnerFeedFormat;
  payloadText?: string | null;
  triggerKind: 'MANUAL_UPLOAD' | 'MANUAL_URL' | 'SCHEDULED_JOB';
  actorUid: string;
  idempotencyKey?: string;
  nowIso?: string;
}): Promise<{
  run: PartnerFeedRunRecord;
  imported_rows: number;
  matched_canonical: number;
  queued_moderation: number;
  images_queued: number;
  image_sync_job_ids: string[];
  errors: string[];
}> {
  const { env, businessId, branchId, partner } = opts;
  const nowIso = opts.nowIso || new Date().toISOString();
  const asOfDate = nowIso.slice(0, 10);
  const runId = nextId('pfr');
  const formatRaw = opts.format && opts.format !== 'NONE' ? opts.format : partner.feed_format;

  if (formatRaw !== 'CSV' && formatRaw !== 'JSON' && formatRaw !== 'XML') {
    throw new GuardError(400, 'INVALID_FEED_FORMAT', 'Partner feed format must be CSV, JSON, or XML.');
  }

  const { config } = await loadEffectivePartnerConfig(env.DB, businessId, branchId, asOfDate);

  let rawText = opts.payloadText ? String(opts.payloadText) : '';
  if (!rawText.trim()) {
    if (!partner.feed_url) {
      throw new GuardError(400, 'MISSING_FEED_SOURCE', 'Provide feed payload text or configure partner feed_url.');
    }
    rawText = await fetchBoundedExternalText(partner.feed_url, {
      authHeader: partner.feed_auth_header,
      maxBytes: MAX_FEED_PAYLOAD_BYTES,
    });
  }

  let parsed;
  try {
    parsed = parsePartnerCatalogFeed(formatRaw, rawText, {
      maxRows: config.sync_max_items_per_run,
    });
  } catch (err) {
    if (err instanceof PartnerFeedValidationError) {
      await env.DB.prepare(
        `UPDATE partners SET last_feed_sync_at = ?, last_feed_status = 'FAILED', last_feed_error = ?, updated_at = ? WHERE id = ? AND business_id = ?`
      )
        .bind(nowIso, err.message, nowIso, partner.id, businessId)
        .run()
        .catch(() => undefined);
      throw new GuardError(err.status, err.code, err.message);
    }
    throw err;
  }

  const pool = await loadBoundedCanonicalPoolForItems(
    env.DB,
    businessId,
    partner.partner_code,
    partner.listing_type,
    parsed.items
  );

  const existingItemsRes = await env.DB.prepare(
    `SELECT id, external_item_id, r2_document_id, r2_key, canonical_media_id, image_sync_status, image_source_url
     FROM partner_catalog_items
     WHERE business_id = ? AND partner_id = ?
     LIMIT 200`
  )
    .bind(businessId, partner.id)
    .all<{
      id: string;
      external_item_id: string;
      r2_document_id: string | null;
      r2_key: string | null;
      canonical_media_id: string | null;
      image_sync_status: 'NONE' | 'PENDING' | 'SYNCED' | 'FAILED';
      image_source_url: string | null;
    }>()
    .catch(() => ({ results: [] }));

  const existingItemMap = new Map(
    (existingItemsRes.results || []).map((r) => [r.external_item_id, r])
  );

  const stmts: D1Statement[] = [];
  const itemsToQueueImages: string[] = [];
  let matchedCanonical = 0;
  let queuedModeration = 0;
  const sellerIdType =
    partner.listing_type === 'affiliate' ? 'AFFILIATE_OFFER_ID' : 'PARTNER_ITEM_ID';

  for (const item of parsed.items) {
    const prev = existingItemMap.get(item.external_item_id);
    const itemIdempotencyKeys = await buildPartnerFeedItemIdempotencyKeys(
      partner.id,
      businessId,
      branchId,
      opts.idempotencyKey || runId,
      item.external_item_id
    );
    const catalogItemId = prev?.id || nextId('pci');

    const resolution = resolveItemToCanonicalCatalog({
      input: {
        description: item.title,
        brand: item.brand,
        unit: item.unit,
        gtin: item.gtin,
        seller_identifier: item.external_item_id,
        seller_identifier_type: sellerIdType,
        listing_type: partner.listing_type,
        asOfDate,
      },
      catalogItems: pool.catalogItems,
      aliases: pool.aliases,
      synonyms: pool.synonyms,
      existingMappings: pool.existingMappings,
    });

    let canonicalId: string | null = resolution.matched ? resolution.canonical_id : null;
    let sellerMappingId: string | null = null;
    let moderationQueueId: string | null = null;
    let networkListingId: string | null = null;
    let mappingStatus: PartnerCatalogItemRecord['mapping_status'] = 'UNMATCHED';

    if (canonicalId) {
      matchedCanonical += 1;
      mappingStatus = 'MATCHED';
      sellerMappingId = nextId('csm');
      const mapMethod =
        resolution.match_method === 'NONE' ? 'MANUAL' : resolution.match_method;

      stmts.push(
        env.DB.prepare(
          `INSERT INTO canonical_seller_mappings (
            id, business_id, branch_id, listing_type, partner_code, seller_identifier_type,
            seller_identifier, canonical_id, original_description, original_brand, original_unit,
            original_gtin, original_specs, normalized_token_key, mapping_status, match_method,
            confidence_bps, source_provenance_json, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, listing_type, seller_identifier_type, seller_identifier) DO UPDATE SET
            canonical_id = excluded.canonical_id,
            original_description = excluded.original_description,
            original_brand = excluded.original_brand,
            original_unit = excluded.original_unit,
            original_gtin = excluded.original_gtin,
            match_method = excluded.match_method,
            confidence_bps = excluded.confidence_bps,
            mapping_status = 'ACTIVE',
            updated_at = excluded.updated_at`
        ).bind(
          sellerMappingId,
          businessId,
          branchId,
          partner.listing_type,
          partner.partner_code,
          sellerIdType,
          item.external_item_id,
          canonicalId,
          item.title,
          item.brand,
          item.unit,
          item.gtin,
          null,
          resolution.normalized_token_key,
          mapMethod,
          resolution.confidence_bps,
          JSON.stringify({ source_system: 'partner_feed', source_ref: partner.partner_code }),
          itemIdempotencyKeys.seller,
          opts.actorUid,
          nowIso,
          nowIso
        )
      );

      // Register Three-Tier Network Listing (partner & affiliate NEVER claim platform_controlled_stock = 1)
      const validatedListing = buildValidatedNetworkListing({
        business_id: businessId,
        branch_id: branchId,
        canonical_id: canonicalId,
        listing_type: partner.listing_type,
        partner_code: partner.partner_code,
        seller_identifier: item.external_item_id,
        seller_description: item.title,
        shop_name: partner.name,
        currency: item.currency || partner.settlement_currency,
        price_minor: item.price_minor,
        promo_price_minor: item.promo_price_minor,
        reported_available_qty: item.reported_stock_qty,
        external_offer_url: item.external_url,
      });

      networkListingId = `cnl_${partner.id}_${item.external_item_id.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, 90);
      const listingStatus = item.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
      stmts.push(
        env.DB.prepare(
          `INSERT INTO commerce_network_listings (
            id, business_id, branch_id, canonical_id, seller_mapping_id, listing_type,
            partner_code, seller_identifier, seller_description, shop_name, county, town,
            currency, price_minor, promo_price_minor, platform_controlled_stock, stock_control_mode,
            reported_available_qty, external_offer_url, disclosure_text, attributes_json,
            status, is_sponsored, last_price_verified_at, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            canonical_id = excluded.canonical_id,
            seller_description = excluded.seller_description,
            price_minor = excluded.price_minor,
            promo_price_minor = excluded.promo_price_minor,
            reported_available_qty = excluded.reported_available_qty,
            external_offer_url = excluded.external_offer_url,
            status = excluded.status,
            last_price_verified_at = excluded.last_price_verified_at,
            updated_at = excluded.updated_at`
        ).bind(
          networkListingId,
          businessId,
          branchId,
          canonicalId,
          sellerMappingId,
          validatedListing.listing_type,
          partner.partner_code,
          item.external_item_id,
          item.title,
          partner.name,
          item.currency || partner.settlement_currency || 'KES',
          validatedListing.price_minor,
          validatedListing.promo_price_minor,
          validatedListing.platform_controlled_stock,
          validatedListing.stock_control_mode,
          validatedListing.reported_available_qty,
          validatedListing.external_offer_url,
          validatedListing.disclosure_text,
          JSON.stringify({ partner_id: partner.id, feed_run_id: runId }),
          listingStatus,
          nowIso,
          itemIdempotencyKeys.listing,
          opts.actorUid,
          nowIso,
          nowIso
        )
      );

      const effectivePrice =
        validatedListing.promo_price_minor !== null &&
        validatedListing.promo_price_minor < validatedListing.price_minor
          ? validatedListing.promo_price_minor
          : validatedListing.price_minor;

      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO canonical_price_history (
            id, canonical_id, business_id, branch_id, listing_id, listing_type, shop_name,
            currency, price_minor, promo_price_minor, effective_price_minor,
            availability_status, reported_available_qty, is_sponsored, source_kind,
            observed_at, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
        ).bind(
          nextId('cph'),
          canonicalId,
          businessId,
          branchId,
          networkListingId,
          partner.listing_type,
          partner.name,
          item.currency || partner.settlement_currency || 'KES',
          validatedListing.price_minor,
          validatedListing.promo_price_minor,
          effectivePrice,
          partner.listing_type === 'affiliate' ? 'EXTERNAL_UNCONTROLLED' : 'PARTNER_REPORTED',
          validatedListing.reported_available_qty,
          partner.listing_type === 'affiliate' ? 'AFFILIATE_SYNC' : 'PARTNER_FEED',
          nowIso,
          `feed_${runId}_${item.external_item_id}`.slice(0, 120),
          opts.actorUid,
          nowIso
        )
      );
    } else {
      queuedModeration += 1;
      mappingStatus = 'MODERATION_PENDING';
      moderationQueueId = `cmq_${partner.id}_${item.external_item_id.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, 90);
      const top = resolution.suggested_matches[0] || null;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO canonical_moderation_queue (
            id, business_id, branch_id, listing_type, partner_code, seller_identifier_type,
            seller_identifier, original_description, original_brand, original_unit,
            extracted_gtin, category_hint, unit_price_minor, normalized_token_key,
            suggested_matches_json, top_candidate_canonical_id, top_candidate_score_bps,
            status, submitted_by, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            original_description = excluded.original_description,
            unit_price_minor = excluded.unit_price_minor,
            suggested_matches_json = excluded.suggested_matches_json,
            top_candidate_canonical_id = excluded.top_candidate_canonical_id,
            top_candidate_score_bps = excluded.top_candidate_score_bps,
            updated_at = excluded.updated_at`
        ).bind(
          moderationQueueId,
          businessId,
          branchId,
          partner.listing_type,
          partner.partner_code,
          sellerIdType,
          item.external_item_id,
          item.title,
          item.brand,
          item.unit,
          resolution.extracted_gtin,
          item.category,
          item.price_minor,
          resolution.normalized_token_key,
          JSON.stringify(resolution.suggested_matches),
          top?.canonical_id ?? null,
          top?.score_bps ?? 0,
          opts.actorUid,
          itemIdempotencyKeys.moderation,
          nowIso,
          nowIso
        )
      );
    }

    const imageChanged = item.image_source_url && item.image_source_url !== prev?.image_source_url;
    const needsImageSync =
      Boolean(item.image_source_url) &&
      (imageChanged || !prev?.r2_key || prev?.image_sync_status !== 'SYNCED');
    const nextImgStatus: PartnerCatalogItemRecord['image_sync_status'] = !item.image_source_url
      ? 'NONE'
      : needsImageSync
        ? 'PENDING'
        : 'SYNCED';

    if (needsImageSync) {
      itemsToQueueImages.push(catalogItemId);
    }

    stmts.push(
      env.DB.prepare(
        `INSERT INTO partner_catalog_items (
          id, business_id, branch_id, partner_id, external_item_id, gtin, title, brand,
          category, unit, price_minor, promo_price_minor, currency, reported_stock_qty,
          external_url, image_source_url, r2_document_id, r2_key, canonical_media_id,
          image_sync_status, canonical_id, seller_mapping_id, moderation_queue_id,
          network_listing_id, mapping_status, last_feed_run_id, feed_synced_at,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, partner_id, external_item_id) DO UPDATE SET
          gtin = excluded.gtin,
          title = excluded.title,
          brand = excluded.brand,
          category = excluded.category,
          unit = excluded.unit,
          price_minor = excluded.price_minor,
          promo_price_minor = excluded.promo_price_minor,
          currency = excluded.currency,
          reported_stock_qty = excluded.reported_stock_qty,
          external_url = excluded.external_url,
          image_source_url = excluded.image_source_url,
          image_sync_status = CASE
            WHEN partner_catalog_items.image_source_url = excluded.image_source_url AND partner_catalog_items.image_sync_status = 'SYNCED'
            THEN 'SYNCED'
            ELSE excluded.image_sync_status
          END,
          canonical_id = COALESCE(excluded.canonical_id, partner_catalog_items.canonical_id),
          seller_mapping_id = COALESCE(excluded.seller_mapping_id, partner_catalog_items.seller_mapping_id),
          moderation_queue_id = excluded.moderation_queue_id,
          network_listing_id = COALESCE(excluded.network_listing_id, partner_catalog_items.network_listing_id),
          mapping_status = excluded.mapping_status,
          last_feed_run_id = excluded.last_feed_run_id,
          feed_synced_at = excluded.feed_synced_at,
          status = excluded.status,
          updated_at = excluded.updated_at`
      ).bind(
        catalogItemId,
        businessId,
        branchId,
        partner.id,
        item.external_item_id,
        item.gtin,
        item.title,
        item.brand,
        item.category,
        item.unit,
        item.price_minor,
        item.promo_price_minor,
        item.currency || partner.settlement_currency || 'KES',
        item.reported_stock_qty,
        item.external_url,
        item.image_source_url,
        prev?.r2_document_id ?? null,
        prev?.r2_key ?? null,
        prev?.canonical_media_id ?? null,
        nextImgStatus,
        canonicalId,
        sellerMappingId,
        moderationQueueId,
        networkListingId,
        mappingStatus,
        runId,
        nowIso,
        item.status,
        nowIso,
        nowIso
      )
    );
  }

  const runStatus: PartnerFeedRunRecord['status'] =
    parsed.items.length === 0 && parsed.errors.length > 0
      ? 'FAILED'
      : parsed.errors.length > 0
        ? 'PARTIAL'
        : 'COMPLETED';

  stmts.push(
    env.DB.prepare(
      `INSERT INTO partner_feed_runs (
        id, business_id, branch_id, partner_id, format, trigger_kind, status,
        total_rows, imported_rows, matched_canonical, queued_moderation, images_queued,
        error_message, idempotency_key, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      runId,
      businessId,
      branchId,
      partner.id,
      formatRaw,
      opts.triggerKind,
      runStatus,
      parsed.total_parsed,
      parsed.items.length,
      matchedCanonical,
      queuedModeration,
      itemsToQueueImages.length,
      parsed.errors.length > 0 ? parsed.errors.slice(0, 5).join(' | ') : null,
      opts.idempotencyKey || runId,
      nowIso,
      nowIso
    )
  );

  stmts.push(
    env.DB.prepare(
      `UPDATE partners
       SET last_feed_sync_at = ?,
           last_feed_status = ?,
           last_feed_error = ?,
           updated_at = ?
       WHERE id = ? AND business_id = ? AND branch_id = ?`
    ).bind(
      nowIso,
      runStatus,
      parsed.errors.length > 0 ? parsed.errors[0] : null,
      nowIso,
      partner.id,
      businessId
    )
  );

  await runBatches(env.DB, stmts);

  const imageJobIds: string[] = [];
  if (itemsToQueueImages.length > 0) {
    const chunkSize = Math.max(1, Math.min(5, config.image_sync_max_per_run));
    const bus = new D1JobBus(env.DB);
    const jobInputs = [];
    for (let i = 0; i < itemsToQueueImages.length; i += chunkSize) {
      const chunk = itemsToQueueImages.slice(i, i + chunkSize);
      jobInputs.push({
        business_id: businessId,
        branch_id: branchId,
        type: 'partner_image_sync' as const,
        payload: {
          partner_id: partner.id,
          item_ids: chunk,
        },
        idempotency_key: `pimg:${runId}:${i}`,
        run_at: nowIso,
      });
    }

    // Keep each image-sync job's existing five-item payload, but batch queue writes.
    // D1JobBus.enqueueBatch accepts at most 50 jobs per call.
    for (let offset = 0; offset < jobInputs.length; offset += 50) {
      const enqueued = await bus.enqueueBatch(jobInputs.slice(offset, offset + 50));
      imageJobIds.push(...enqueued.map((result) => result.job.id));
    }
  }

  return {
    run: {
      id: runId,
      business_id: businessId,
      branch_id: branchId,
      partner_id: partner.id,
      format: formatRaw,
      trigger_kind: opts.triggerKind,
      status: runStatus,
      total_rows: parsed.total_parsed,
      imported_rows: parsed.items.length,
      matched_canonical: matchedCanonical,
      queued_moderation: queuedModeration,
      images_queued: itemsToQueueImages.length,
      error_message: parsed.errors.length > 0 ? parsed.errors.slice(0, 5).join(' | ') : null,
      started_at: nowIso,
      completed_at: nowIso,
    },
    imported_rows: parsed.items.length,
    matched_canonical: matchedCanonical,
    queued_moderation: queuedModeration,
    images_queued: itemsToQueueImages.length,
    image_sync_job_ids: imageJobIds,
    errors: parsed.errors,
  };
}

export async function syncPartnerImagesToR2(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  partnerId: string;
  itemIds?: readonly string[];
  maxImages?: number;
  allowCanonicalMediaWrite?: boolean;
  actorUid: string;
  nowIso?: string;
}): Promise<{
  processed: number;
  synced: number;
  failed: number;
  results: Array<{ item_id: string; status: 'SYNCED' | 'FAILED'; r2_key?: string; error?: string }>;
}> {
  const { env, businessId, branchId, partnerId } = opts;
  const nowIso = opts.nowIso || new Date().toISOString();
  const limit = Math.max(1, Math.min(5, Math.trunc(opts.maxImages ?? 5)));

  let rows: Array<{
    id: string;
    canonical_id: string | null;
    canonical_media_id: string | null;
    external_item_id: string;
    image_source_url: string | null;
  }> = [];

  if (opts.itemIds && opts.itemIds.length > 0) {
    const cleanIds = opts.itemIds.slice(0, limit);
    const ph = cleanIds.map(() => '?').join(', ');
    const res = await env.DB.prepare(
      `SELECT id, canonical_id, canonical_media_id, external_item_id, image_source_url
       FROM partner_catalog_items
       WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND id IN (${ph})
         AND image_source_url IS NOT NULL
       LIMIT ?`
    )
      .bind(businessId, partnerId, branchId, ...cleanIds, limit)
      .all<{
        id: string;
        canonical_id: string | null;
        canonical_media_id: string | null;
        external_item_id: string;
        image_source_url: string | null;
      }>();
    rows = res.results || [];
  } else {
    const res = await env.DB.prepare(
      `SELECT id, canonical_id, canonical_media_id, external_item_id, image_source_url
       FROM partner_catalog_items
       WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND image_sync_status = 'PENDING'
         AND image_source_url IS NOT NULL
       ORDER BY updated_at ASC
       LIMIT ?`
    )
      .bind(businessId, partnerId, branchId, limit)
      .all<{
        id: string;
        canonical_id: string | null;
        canonical_media_id: string | null;
        external_item_id: string;
        image_source_url: string | null;
      }>();
    rows = res.results || [];
  }

  // Canonical media is shared across partner items. Prefetch the bounded set once
  // instead of issuing one canonical_media SELECT for every image in the job.
  const canonicalIds = [...new Set(rows.map((row) => row.canonical_id).filter((id): id is string => Boolean(id)))];
  const canonicalMediaById = new Map<string, { media_id: string; business_id: string }>();
  let canonicalMediaPrefetchSucceeded = false;
  if (canonicalIds.length > 0) {
    try {
      const canonicalMediaRes = await env.DB.prepare(
        `SELECT canonical_id, media_id, business_id
         FROM canonical_media
         WHERE business_id = ? AND canonical_id IN (${canonicalIds.map(() => '?').join(', ')})`
      )
        .bind(businessId, ...canonicalIds)
        .all<{ canonical_id: string; media_id: string; business_id: string }>();
      for (const media of canonicalMediaRes.results || []) {
        // Match the old LIMIT 1 behaviour: retain the first row returned for each canonical ID.
        if (!canonicalMediaById.has(media.canonical_id)) {
          canonicalMediaById.set(media.canonical_id, media);
        }
      }
      canonicalMediaPrefetchSucceeded = true;
    } catch {
      // Keep the original per-item lookup as a failure-only compatibility fallback.
    }
  }

  const storage = new WorkerStorageService(env);
  const results: Array<{ item_id: string; status: 'SYNCED' | 'FAILED'; r2_key?: string; error?: string }> = [];
  let synced = 0;
  let failed = 0;

  for (const row of rows) {
    const safeUrl = validateSafeExternalUrl(row.image_source_url);
    if (!safeUrl) {
      failed += 1;
      await env.DB.prepare(
        `UPDATE partner_catalog_items SET image_sync_status = 'FAILED', updated_at = ? WHERE id = ? AND business_id = ? AND partner_id = ? AND branch_id = ?`
      )
        .bind(nowIso, row.id, businessId, partnerId, branchId)
        .run();
      results.push({ item_id: row.id, status: 'FAILED', error: 'Invalid or unsafe image URL' });
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const imgRes = await fetch(safeUrl, { signal: controller.signal });
      if (!imgRes.ok) {
        throw new Error(`HTTP ${imgRes.status}`);
      }
      const rawContentType = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      if (!rawContentType.startsWith('image/')) {
        throw new Error(`Unsupported content-type ${rawContentType}`);
      }
      const buf = new Uint8Array(await imgRes.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > MAX_REMOTE_IMAGE_BYTES) {
        throw new Error(`Image size ${buf.byteLength} out of bounds`);
      }

      const stored = await storage.put({
        businessId,
        branchId,
        kind: 'canonical_media',
        bytes: buf,
        mimeType: rawContentType,
        uploadedBy: opts.actorUid,
        linkedEntity: `partner_item:${row.id}`,
        filename: `${row.external_item_id}.${rawContentType.split('/')[1] || 'jpg'}`,
        nowIso,
      });

      let canonicalMediaId: string | null = null;
      if (row.canonical_id) {
        let existingCanonicalMedia = canonicalMediaPrefetchSucceeded
          ? canonicalMediaById.get(row.canonical_id) || null
          : await env.DB.prepare(
              'SELECT media_id, business_id FROM canonical_media WHERE canonical_id = ? LIMIT 1'
            )
              .bind(row.canonical_id)
              .first<{ media_id: string; business_id: string }>();
        if (!existingCanonicalMedia && opts.allowCanonicalMediaWrite) {
          const proposedMediaId = `cm_${stored.document.content_hash.slice(0, 16)}`;
          await env.DB.prepare(
            `INSERT OR IGNORE INTO canonical_media (
              media_id, canonical_id, business_id, content_hash, r2_key, mime_type,
              width, height, size_bytes, storage_backend, inline_fallback, uploaded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, NULL, ?, ?)`
          )
            .bind(
              proposedMediaId,
              row.canonical_id,
              businessId,
              stored.document.content_hash,
              stored.document.r2_key,
              stored.document.mime_type,
              stored.document.size,
              stored.storage_backend,
              opts.actorUid,
              nowIso
            )
            .run();
          existingCanonicalMedia = await env.DB.prepare(
            'SELECT media_id, business_id FROM canonical_media WHERE canonical_id = ? LIMIT 1'
          )
            .bind(row.canonical_id)
            .first<{ media_id: string; business_id: string }>();
          if (existingCanonicalMedia && canonicalMediaPrefetchSucceeded) {
            canonicalMediaById.set(row.canonical_id, existingCanonicalMedia);
          }
        }
        if (existingCanonicalMedia?.business_id === businessId) {
          canonicalMediaId = existingCanonicalMedia.media_id;
          if (opts.allowCanonicalMediaWrite) {
            await env.DB.prepare(
              `UPDATE canonical_media
               SET content_hash = ?, r2_key = ?, mime_type = ?, size_bytes = ?,
                   storage_backend = ?, uploaded_by = ?
               WHERE canonical_id = ? AND business_id = ?`
            )
              .bind(
                stored.document.content_hash,
                stored.document.r2_key,
                stored.document.mime_type,
                stored.document.size,
                stored.storage_backend,
                opts.actorUid,
                row.canonical_id,
                businessId
              )
              .run();
          }
        }
      }

      await env.DB.prepare(
        `UPDATE partner_catalog_items
         SET r2_document_id = ?, r2_key = ?, canonical_media_id = ?, image_sync_status = 'SYNCED', updated_at = ?
         WHERE id = ? AND business_id = ? AND partner_id = ? AND branch_id = ?`
      )
        .bind(stored.document.id, stored.document.r2_key, canonicalMediaId, nowIso, row.id, businessId, partnerId, branchId)
        .run();

      synced += 1;
      results.push({ item_id: row.id, status: 'SYNCED', r2_key: stored.document.r2_key });
    } catch (err) {
      failed += 1;
      await env.DB.prepare(
        `UPDATE partner_catalog_items SET image_sync_status = 'FAILED', updated_at = ? WHERE id = ? AND business_id = ? AND partner_id = ? AND branch_id = ?`
      )
        .bind(nowIso, row.id, businessId, partnerId, branchId)
        .run();
      results.push({
        item_id: row.id,
        status: 'FAILED',
        error: err instanceof Error ? err.message : 'Image sync error',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    processed: rows.length,
    synced,
    failed,
    results,
  };
}

export async function createSignedPartnerClick(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  partner: RawPartnerDbRow;
  partnerItemId?: string | null;
  canonicalId?: string | null;
  targetUrl?: string | null;
  shopperUid?: string | null;
  referralTag?: string | null;
  utmSource?: string | null;
  utmCampaign?: string | null;
  nowIso?: string;
}): Promise<{ click: PartnerClickRecord; tracking_path: string }> {
  const { env, businessId, branchId, partner } = opts;
  if (String(partner.branch_id || 'main') !== branchId) {
    throw new GuardError(409, 'PARTNER_BRANCH_MISMATCH', 'Partner belongs to a different branch.');
  }
  const nowIso = opts.nowIso || new Date().toISOString();
  const { config } = await loadEffectivePartnerConfig(env.DB, businessId, branchId, nowIso.slice(0, 10));
  const retentionDays = Math.max(
    1,
    Number(partner.retention_window_days || config.default_retention_window_days)
  );

  let resolvedTarget = opts.targetUrl ? cleanText(opts.targetUrl, 512) : null;
  let canonicalId = opts.canonicalId ? cleanText(opts.canonicalId, 96) : null;

  if (opts.partnerItemId) {
    const item = await env.DB.prepare(
      `SELECT id, external_url, canonical_id FROM partner_catalog_items
       WHERE id = ? AND business_id = ? AND branch_id = ? AND partner_id = ? LIMIT 1`
    )
      .bind(opts.partnerItemId, businessId, branchId, partner.id)
      .first<{ id: string; external_url: string; canonical_id: string | null }>();
    if (!item) {
      throw new GuardError(404, 'PARTNER_ITEM_NOT_FOUND', 'Partner catalogue item not found.');
    }
    resolvedTarget = resolvedTarget || item.external_url;
    if (canonicalId && item.canonical_id && canonicalId !== item.canonical_id) {
      throw new GuardError(400, 'CANONICAL_ITEM_MISMATCH', 'canonical_id does not match the selected partner item.');
    }
    canonicalId = item.canonical_id || canonicalId;
  }
  if (canonicalId) {
    const canonical = await env.DB.prepare('SELECT id FROM canonical_catalog WHERE id = ? LIMIT 1')
      .bind(canonicalId)
      .first<{ id: string }>();
    if (!canonical) {
      throw new GuardError(404, 'CANONICAL_NOT_FOUND', 'Canonical product does not exist.');
    }
  }

  resolvedTarget = resolvedTarget || partner.deep_link_base_url;
  const safeTarget = validateSafeExternalUrl(resolvedTarget);
  if (!safeTarget) {
    throw new GuardError(
      400,
      'INVALID_TARGET_URL',
      'Provide a valid external target_url or configure partner deep_link_base_url.'
    );
  }

  const clickId = nextId('pclk');
  const shopperHash = opts.shopperUid
    ? (await sha256HexString(`shopper:${opts.shopperUid}`)).slice(0, 24)
    : `anon_${clickId}`;
  const issuedMs = Date.parse(nowIso) || Date.now();
  const expiresAt = new Date(issuedMs + retentionDays * 86_400_000).toISOString();

  const secret = await resolvePartnerSigningSecret(env);
  const signed = await signClickPayload(
    {
      click_id: clickId,
      business_id: businessId,
      branch_id: branchId,
      partner_id: partner.id,
      partner_item_id: opts.partnerItemId || null,
      canonical_id: canonicalId,
      shopper_hash: shopperHash,
      referral_tag: opts.referralTag || null,
      issued_at: nowIso,
      expires_at: expiresAt,
    },
    secret
  );

  const deepLinkUrl = buildPartnerDeepLink({
    targetUrl: safeTarget,
    partnerCode: partner.partner_code,
    clickToken: signed.click_token,
    referralTag: opts.referralTag,
    utmSource: opts.utmSource,
    utmCampaign: opts.utmCampaign,
  });

  await env.DB.prepare(
    `INSERT INTO partner_clicks (
      id, business_id, branch_id, partner_id, partner_item_id, canonical_id,
      click_token, signature_hex, signature_verified, shopper_hash, referral_tag,
      utm_source, utm_campaign, target_url, deep_link_url, clicked_at, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      clickId,
      businessId,
      branchId,
      partner.id,
      opts.partnerItemId || null,
      canonicalId,
      signed.click_token,
      signed.signature_hex,
      shopperHash,
      opts.referralTag || null,
      opts.utmSource || 'maze_partner',
      opts.utmCampaign || null,
      safeTarget,
      deepLinkUrl,
      nowIso,
      expiresAt,
      nowIso
    )
    .run();

  return {
    click: {
      id: clickId,
      business_id: businessId,
      branch_id: branchId,
      partner_id: partner.id,
      partner_item_id: opts.partnerItemId || null,
      canonical_id: canonicalId,
      click_token: signed.click_token,
      signature_hex: signed.signature_hex,
      signature_verified: 1,
      shopper_hash: shopperHash,
      referral_tag: opts.referralTag || null,
      utm_source: opts.utmSource || 'maze_partner',
      utm_campaign: opts.utmCampaign || null,
      target_url: safeTarget,
      deep_link_url: deepLinkUrl,
      clicked_at: nowIso,
      expires_at: expiresAt,
      created_at: nowIso,
    },
    tracking_path: `/api/v2/partners/c/${encodeURIComponent(signed.click_token)}`,
  };
}

export async function recordAndAccrueConversion(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  partner: RawPartnerDbRow;
  externalOrderId: string;
  orderTotalMinor: number;
  category?: string | null;
  clickToken?: string | null;
  referralTag?: string | null;
  shopperHash?: string | null;
  overrideCommissionMinor?: number | null;
  overrideTaxMinor?: number | null;
  status?: 'PENDING' | 'APPROVED';
  source: 'POSTBACK' | 'REPORT_IMPORT' | 'MANUAL';
  convertedAtIso?: string;
  actorUid: string;
  idempotencyKey: string;
  importContext?: {
    partnerRules: PartnerRuleRecord[];
    schedules: PartnerCommissionScheduleRecord[];
    taxRules: TaxRateRuleRow[];
    clicks: PartnerClickRecord[];
  };
}): Promise<{ conversion: PartnerConversionRecord; deduplicated: boolean }> {
  const { env, businessId, branchId, partner } = opts;
  if (String(partner.branch_id || 'main') !== branchId) {
    throw new GuardError(409, 'PARTNER_BRANCH_MISMATCH', 'Partner belongs to a different branch.');
  }
  const convertedAt = opts.convertedAtIso || new Date().toISOString();
  const entryDate = convertedAt.slice(0, 10);
  const nowIso = new Date().toISOString();

  const existing = await env.DB.prepare(
    `SELECT * FROM partner_conversions WHERE business_id = ? AND partner_id = ? AND external_order_id = ? LIMIT 1`
  )
    .bind(businessId, partner.id, opts.externalOrderId)
    .first<PartnerConversionRecord>();

  if (existing) {
    return { conversion: existing, deduplicated: true };
  }

  let config: ResolvedPartnerConfig;
  let schedules: PartnerCommissionScheduleRecord[];
  let taxRules: TaxRateRuleRow[];
  let clicks: PartnerClickRecord[];
  if (opts.importContext) {
    config = resolveEffectivePartnerRulesConfig(opts.importContext.partnerRules, {
      business_id: businessId,
      branch_id: branchId,
      as_of_date: entryDate,
    });
    schedules = opts.importContext.schedules;
    taxRules = opts.importContext.taxRules;
    clicks = opts.importContext.clicks;
  } else {
    const [configRes, schedulesRes, taxRulesRes, clicksRes] = await Promise.all([
      loadEffectivePartnerConfig(env.DB, businessId, branchId, entryDate),
      env.DB.prepare(
        `SELECT * FROM partner_commission_schedules
         WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND active = 1
         ORDER BY priority ASC, effective_from DESC
         LIMIT 60`
      )
        .bind(businessId, partner.id, branchId)
        .all<PartnerCommissionScheduleRecord>()
        .catch(() => ({ results: [] as PartnerCommissionScheduleRecord[] })),
      env.DB.prepare('SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status FROM tax_rate_rules ORDER BY effective_from DESC LIMIT 20')
        .all<TaxRateRuleRow>()
        .catch(() => ({ results: [] as TaxRateRuleRow[] })),
      env.DB.prepare(
        `SELECT * FROM partner_clicks
         WHERE business_id = ? AND partner_id = ? AND branch_id = ?
         ORDER BY clicked_at DESC
         LIMIT 80`
      )
        .bind(businessId, partner.id, branchId)
        .all<PartnerClickRecord>()
        .catch(() => ({ results: [] as PartnerClickRecord[] })),
    ]);
    config = configRes.config;
    schedules = schedulesRes.results || [];
    taxRules = taxRulesRes.results || [];
    clicks = clicksRes.results || [];
  }

  const retentionDays = Math.max(
    1,
    Number(partner.retention_window_days || config.default_retention_window_days)
  );
  const attribution = attributeConversionToClick({
    clicks,
    businessId,
    partnerId: partner.id,
    convertedAtIso: convertedAt,
    retentionWindowDays: retentionDays,
    clickToken: opts.clickToken,
    referralTag: opts.referralTag,
    shopperHash: opts.shopperHash,
  });

  const cleanCategory = cleanText(opts.category, 80) || '*';
  const schedule = resolveEffectivePartnerCommissionSchedule(schedules, {
    partner_id: partner.id,
    category: cleanCategory,
    as_of_date: entryDate,
  });

  const calc = calculatePartnerCommissionMinor({
    orderTotalMinor: opts.orderTotalMinor,
    schedule,
    taxApplicable: config.commission_tax_applicable,
    taxRules,
    asOfDate: entryDate,
  });

  const grossCommMinor =
    opts.overrideCommissionMinor !== undefined && opts.overrideCommissionMinor !== null
      ? Math.max(0, Math.round(opts.overrideCommissionMinor))
      : calc.gross_commission_minor;
  const taxMinor =
    opts.overrideTaxMinor !== undefined && opts.overrideTaxMinor !== null
      ? Math.max(0, Math.round(opts.overrideTaxMinor))
      : calc.tax_minor;

  const convId = nextId('pcnv');
  const convStatus = opts.status === 'PENDING' ? 'PENDING' : 'APPROVED';
  const attributedBy =
    opts.source === 'REPORT_IMPORT' && !attribution.matched_click
      ? 'REPORT_IMPORT'
      : attribution.attributed_by;

  let accrualJournalId: string | null = null;
  const journalData =
    convStatus === 'APPROVED' && grossCommMinor + taxMinor > 0
      ? buildPartnerAccrualJournalData({
          journalId: `j_pacc_${convId}`,
          businessId,
          branchId,
          legalEntityId: opts.legalEntityId,
          partnerCode: partner.partner_code,
          conversionId: convId,
          externalOrderId: opts.externalOrderId,
          entryDate,
          grossCommissionMinor: grossCommMinor,
          taxMinor,
          idempotencyKey: `pacc_${opts.idempotencyKey}`,
          createdBy: opts.actorUid,
          createdAt: nowIso,
        })
      : null;

  const insertConvStmt = env.DB.prepare(
    `INSERT INTO partner_conversions (
      id, business_id, branch_id, partner_id, external_order_id, click_id, attributed_by,
      category, currency, order_total_minor, commission_schedule_id, commission_rate_bps,
      commission_fixed_minor, gross_commission_minor, tax_minor, net_commission_minor,
      reversed_commission_minor, reversed_tax_minor, status, source, accrual_journal_id,
      converted_at, idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    convId,
    businessId,
    branchId,
    partner.id,
    opts.externalOrderId,
    attribution.matched_click?.id ?? null,
    attributedBy,
    cleanCategory,
    partner.settlement_currency || 'KES',
    Math.max(0, Math.round(opts.orderTotalMinor)),
    calc.schedule_id,
    calc.rate_bps,
    calc.fixed_fee_minor,
    grossCommMinor,
    taxMinor,
    grossCommMinor,
    convStatus,
    opts.source,
    journalData ? journalData.postingInput.id : null,
    convertedAt,
    opts.idempotencyKey,
    opts.actorUid,
    nowIso,
    nowIso
  );

  if (journalData) {
    accrualJournalId = await postPartnerJournalSafe(env.DB, {
      businessId,
      postingInput: journalData.postingInput,
      idempotencyKey: `pacc_${opts.idempotencyKey}`,
      extraStatements: [insertConvStmt],
      nowIso,
    });
  } else {
    await insertConvStmt.run();
  }

  return {
    deduplicated: false,
    conversion: {
      id: convId,
      business_id: businessId,
      branch_id: branchId,
      partner_id: partner.id,
      external_order_id: opts.externalOrderId,
      click_id: attribution.matched_click?.id ?? null,
      attributed_by: attributedBy,
      category: cleanCategory,
      currency: partner.settlement_currency || 'KES',
      order_total_minor: Math.max(0, Math.round(opts.orderTotalMinor)),
      commission_schedule_id: calc.schedule_id,
      commission_rate_bps: calc.rate_bps,
      commission_fixed_minor: calc.fixed_fee_minor,
      gross_commission_minor: grossCommMinor,
      tax_minor: taxMinor,
      net_commission_minor: grossCommMinor,
      reversed_commission_minor: 0,
      reversed_tax_minor: 0,
      status: convStatus,
      source: opts.source,
      reversal_reason: null,
      accrual_journal_id: accrualJournalId,
      reversal_journal_id: null,
      receipt_journal_id: null,
      reconciliation_id: null,
      converted_at: convertedAt,
      reversed_at: null,
      settled_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
  };
}

export async function reversePartnerConversionRecord(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  conversionId?: string;
  externalOrderId?: string;
  partner?: RawPartnerDbRow;
  includeAlreadyReversed?: boolean;
  reverseCommissionMinor?: number | null;
  reverseTaxMinor?: number | null;
  reason: string;
  actorUid: string;
  idempotencyKey: string;
}): Promise<{ conversion: PartnerConversionRecord; reversal_journal_id: string | null; alreadyReversed?: boolean }> {
  const { env, businessId, branchId } = opts;
  const nowIso = new Date().toISOString();
  const entryDate = nowIso.slice(0, 10);

  const existing = opts.externalOrderId && opts.partner
    ? await env.DB.prepare(
        'SELECT * FROM partner_conversions WHERE business_id = ? AND branch_id = ? AND partner_id = ? AND external_order_id = ? LIMIT 1'
      )
        .bind(businessId, branchId, opts.partner.id, opts.externalOrderId)
        .first<PartnerConversionRecord>()
    : opts.conversionId
      ? await env.DB.prepare(
          'SELECT * FROM partner_conversions WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1'
        )
          .bind(opts.conversionId, businessId, branchId)
          .first<PartnerConversionRecord>()
      : null;
  if (!existing) {
    throw new GuardError(404, 'CONVERSION_NOT_FOUND', 'Partner conversion record not found.');
  }
  if (existing.status === 'REVERSED') {
    return {
      conversion: existing,
      reversal_journal_id: existing.reversal_journal_id,
      ...(opts.includeAlreadyReversed ? { alreadyReversed: true } : {}),
    };
  }

  const partner = opts.partner || await getPartnerByIdScoped(env.DB, businessId, existing.partner_id);
  if (
    partner.business_id !== businessId ||
    partner.id !== existing.partner_id ||
    String(partner.branch_id || 'main') !== branchId
  ) {
    throw new GuardError(404, 'CONVERSION_NOT_FOUND', 'Partner conversion record not found.');
  }
  const revCalc = computePartnerConversionReversal({
    conversion: existing,
    reverseCommissionMinor: opts.reverseCommissionMinor,
    reverseTaxMinor: opts.reverseTaxMinor,
  });

  if (revCalc.reverse_commission_minor <= 0 && revCalc.reverse_tax_minor <= 0) {
    throw new GuardError(400, 'NOTHING_TO_REVERSE', 'Remaining commission to reverse is 0.');
  }

  const reversalKeySuffix = (await sha256HexString(opts.idempotencyKey)).slice(0, 16);
  const journalData =
    existing.accrual_journal_id
      ? buildPartnerReversalJournalData({
          journalId: `j_prev_${existing.id}_${reversalKeySuffix}`,
          businessId,
          branchId,
          legalEntityId: opts.legalEntityId,
          partnerCode: partner.partner_code,
          conversionId: existing.id,
          externalOrderId: existing.external_order_id,
          reversedJournalId: existing.accrual_journal_id,
          reason: opts.reason,
          entryDate,
          reverseCommissionMinor: revCalc.reverse_commission_minor,
          reverseTaxMinor: revCalc.reverse_tax_minor,
          idempotencyKey: `prev_${opts.idempotencyKey}`,
          createdBy: opts.actorUid,
          createdAt: nowIso,
        })
      : null;

  const updateStmt = env.DB.prepare(
    `UPDATE partner_conversions
     SET reversed_commission_minor = ?,
         reversed_tax_minor = ?,
         net_commission_minor = ?,
         status = ?,
         reversal_reason = ?,
         reversal_journal_id = COALESCE(?, reversal_journal_id),
         reversed_at = ?,
         updated_at = ?
     WHERE id = ? AND business_id = ? AND branch_id = ?`
  ).bind(
    revCalc.new_reversed_commission_minor,
    revCalc.new_reversed_tax_minor,
    revCalc.new_net_commission_minor,
    revCalc.next_status,
    opts.reason,
    journalData ? journalData.postingInput.id : null,
    nowIso,
    nowIso,
    existing.id,
    businessId,
    branchId
  );

  let revJournalId: string | null = existing.reversal_journal_id;
  if (journalData) {
    revJournalId = await postPartnerJournalSafe(env.DB, {
      businessId,
      postingInput: journalData.postingInput,
      idempotencyKey: `prev_${opts.idempotencyKey}`,
      extraStatements: [updateStmt],
      nowIso,
    });
  } else {
    await updateStmt.run();
  }

  return {
    reversal_journal_id: revJournalId,
    conversion: {
      ...existing,
      reversed_commission_minor: revCalc.new_reversed_commission_minor,
      reversed_tax_minor: revCalc.new_reversed_tax_minor,
      net_commission_minor: revCalc.new_net_commission_minor,
      status: revCalc.next_status,
      reversal_reason: opts.reason,
      reversal_journal_id: revJournalId,
      reversed_at: nowIso,
      updated_at: nowIso,
    },
  };
}

export async function importPartnerReportRows(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  partner: RawPartnerDbRow;
  format: 'CSV' | 'JSON';
  rawText: string;
  actorUid: string;
  idempotencyKey: string;
}): Promise<{
  created_count: number;
  reversed_count: number;
  skipped_count: number;
  errors: string[];
}> {
  const parsed = parsePartnerConversionReport(opts.format, opts.rawText, { maxRows: 50 });
  let createdCount = 0;
  let reversedCount = 0;

  const hasAccrualRows = parsed.rows.some(
    (row) => row.status !== 'CANCELLED' && row.status !== 'RETURNED'
  );
  const importContext = hasAccrualRows
    ? await (async () => {
        const [rulesRes, schedulesRes, taxRulesRes, clicksRes] = await Promise.all([
          opts.env.DB.prepare(
            `SELECT id, business_id, branch_id, rule_key, value_int, unit,
                    effective_from, effective_to, verification_status, active, notes
             FROM partner_rules
             WHERE business_id IN (?, '*')
               AND branch_id IN (?, '*')
             ORDER BY effective_from DESC
             LIMIT 60`
          )
            .bind(opts.businessId, opts.branchId)
            .all<PartnerRuleRecord>()
            .catch(() => ({ results: [] as PartnerRuleRecord[] })),
          opts.env.DB.prepare(
            `SELECT * FROM partner_commission_schedules
             WHERE business_id = ? AND partner_id = ? AND branch_id = ? AND active = 1
             ORDER BY priority ASC, effective_from DESC
             LIMIT 60`
          )
            .bind(opts.businessId, opts.partner.id, opts.branchId)
            .all<PartnerCommissionScheduleRecord>()
            .catch(() => ({ results: [] as PartnerCommissionScheduleRecord[] })),
          opts.env.DB.prepare('SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status FROM tax_rate_rules ORDER BY effective_from DESC LIMIT 20')
            .all<TaxRateRuleRow>()
            .catch(() => ({ results: [] as TaxRateRuleRow[] })),
          opts.env.DB.prepare(
            `SELECT * FROM partner_clicks
             WHERE business_id = ? AND partner_id = ? AND branch_id = ?
             ORDER BY clicked_at DESC
             LIMIT 80`
          )
            .bind(opts.businessId, opts.partner.id, opts.branchId)
            .all<PartnerClickRecord>()
            .catch(() => ({ results: [] as PartnerClickRecord[] })),
        ]);
        return {
          partnerRules: rulesRes.results || [],
          schedules: schedulesRes.results || [],
          taxRules: taxRulesRes.results || [],
          clicks: clicksRes.results || [],
        };
      })()
    : undefined;

  for (let i = 0; i < parsed.rows.length; i += 1) {
    const row = parsed.rows[i];
    if (row.status === 'CANCELLED' || row.status === 'RETURNED') {
      try {
        const reversed = await reversePartnerConversionRecord({
          env: opts.env,
          businessId: opts.businessId,
          branchId: opts.branchId,
          legalEntityId: opts.legalEntityId,
          partner: opts.partner,
          externalOrderId: row.external_order_id,
          includeAlreadyReversed: true,
          reason: row.notes || `Partner report status ${row.status}`,
          actorUid: opts.actorUid,
          idempotencyKey: `${opts.idempotencyKey}_rev_${i}`,
        });
        if (reversed.conversion.status === 'REVERSED' && !reversed.alreadyReversed) reversedCount += 1;
      } catch (err) {
        if (err instanceof GuardError && err.status === 404 && err.code === 'CONVERSION_NOT_FOUND') continue;
        throw err;
      }
      continue;
    }

    const res = await recordAndAccrueConversion({
      env: opts.env,
      businessId: opts.businessId,
      branchId: opts.branchId,
      legalEntityId: opts.legalEntityId,
      partner: opts.partner,
      externalOrderId: row.external_order_id,
      orderTotalMinor: row.order_total_minor,
      category: row.category,
      clickToken: row.click_token,
      referralTag: row.referral_tag,
      shopperHash: row.shopper_hash,
      overrideCommissionMinor: row.commission_minor,
      overrideTaxMinor: row.tax_minor > 0 ? row.tax_minor : null,
      status: row.status === 'PENDING' ? 'PENDING' : 'APPROVED',
      importContext,
      source: 'REPORT_IMPORT',
      convertedAtIso: row.converted_at,
      actorUid: opts.actorUid,
      idempotencyKey: `${opts.idempotencyKey}_imp_${i}`,
    });
    if (!res.deduplicated) createdCount += 1;
  }

  return {
    created_count: createdCount,
    reversed_count: reversedCount,
    skipped_count: parsed.skipped,
    errors: parsed.errors,
  };
}

export async function verifyPostbackSignatureIfConfigured(
  partner: RawPartnerDbRow,
  request: Request,
  rawBody: string
): Promise<boolean> {
  if (!partner.postback_secret_hash) return false;
  const sigHeader = (request.headers.get('x-partner-signature') || '').trim().toLowerCase();
  const tokenHeader = (request.headers.get('x-partner-secret') || '').trim();
  if (tokenHeader) {
    const hash = await sha256HexString(tokenHeader);
    if (constantTimeEqualHex(hash, partner.postback_secret_hash)) return true;
  }
  if (sigHeader) {
    const expected = await hmacSha256Hex(partner.postback_secret_hash, rawBody);
    if (constantTimeEqualHex(sigHeader, expected)) return true;
  }
  return false;
}
