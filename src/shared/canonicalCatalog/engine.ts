import { buildCanonicalProductTokens, canonicalTokenScore } from '../canonicalProduct.ts';
import type {
  CanonicalCatalogItem,
  CanonicalImageAsset,
  CanonicalPackagingLevel,
  CanonicalProductAlias,
  CanonicalRegulatoryClassRule,
  CanonicalSellerMapping,
  CanonicalSourceProvenance,
  CanonicalTokenSynonym,
  CommerceListingType,
  CommerceNetworkListingInput,
  ModerationSuggestedMatch,
  PresentedNetworkOffer,
  StockControlMode,
} from './types.ts';

export class CanonicalCatalogError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'CanonicalCatalogError';
    this.status = status;
    this.code = code;
  }
}

export interface GtinValidationResult {
  valid: boolean;
  gtin: string | null;
  format: 'GTIN-8' | 'GTIN-12' | 'GTIN-13' | 'GTIN-14' | null;
  reason?: string;
}

const VALID_GTIN_LENGTHS = new Map<number, 'GTIN-8' | 'GTIN-12' | 'GTIN-13' | 'GTIN-14'>([
  [8, 'GTIN-8'],
  [12, 'GTIN-12'],
  [13, 'GTIN-13'],
  [14, 'GTIN-14'],
]);

/**
 * Validates GS1 GTIN check digit (GTIN-8, GTIN-12, GTIN-13, GTIN-14).
 */
export function validateAndNormalizeGtin(raw?: string | null): GtinValidationResult {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, gtin: null, format: null, reason: 'Empty GTIN' };
  }
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) {
    return { valid: false, gtin: null, format: null, reason: 'GTIN must contain digits' };
  }
  const format = VALID_GTIN_LENGTHS.get(digits.length) ?? null;
  if (!format) {
    return {
      valid: false,
      gtin: null,
      format: null,
      reason: `GTIN must be 8, 12, 13, or 14 digits (got ${digits.length})`,
    };
  }
  const body = digits.slice(0, -1);
  const check = Number(digits.slice(-1));
  let sum = 0;
  for (let i = body.length - 1, pos = 0; i >= 0; i -= 1, pos += 1) {
    const n = Number(body[i]);
    sum += pos % 2 === 0 ? n * 3 : n;
  }
  const expected = (10 - (sum % 10)) % 10;
  if (check !== expected) {
    return {
      valid: false,
      gtin: null,
      format,
      reason: `Invalid GTIN check digit (expected ${expected}, got ${check})`,
    };
  }
  return { valid: true, gtin: digits, format };
}

export function normalizeAliasPhrase(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[-_/(),.:·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isEffectiveWindow(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  if (effectiveFrom && effectiveFrom > asOfDate) return false;
  if (effectiveTo && effectiveTo < asOfDate) return false;
  return true;
}

export function resolveEffectiveRegulatoryClass(
  rules: readonly CanonicalRegulatoryClassRule[],
  classCode: string,
  asOfDate: string
): CanonicalRegulatoryClassRule | null {
  const cleanCode = String(classCode || 'UNCLASSIFIED').trim().toUpperCase();
  const candidates = rules
    .filter(
      (r) =>
        Number(r.active ?? 1) === 1 &&
        r.class_code.toUpperCase() === cleanCode &&
        isEffectiveWindow(r.effective_from, r.effective_to, asOfDate)
    )
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return candidates[0] || null;
}

/**
 * Applies DB-backed PHRASE and TOKEN synonyms on top of canonical token/unit normalization
 * so both word-order variants ("rice pishori" vs "pishori rice") and Kenyan multilingual variants
 * ("mchele pishori") deterministically produce the same sorted canonical token signature.
 */
export function buildSynonymAwareTokens(params: {
  name: string;
  brand?: string | null;
  unit?: string | null;
  synonyms?: readonly CanonicalTokenSynonym[];
  asOfDate?: string;
}): string[] {
  const asOf = params.asOfDate || new Date().toISOString().slice(0, 10);
  const activeSynonyms = (params.synonyms || []).filter(
    (s) =>
      Number(s.active ?? 1) === 1 &&
      isEffectiveWindow(s.effective_from, s.effective_to, asOf)
  );

  const phraseSynonyms = activeSynonyms.filter((s) => s.synonym_type === 'PHRASE');
  const tokenMap = new Map<string, string>();
  for (const s of activeSynonyms) {
    if (s.synonym_type === 'TOKEN') {
      const src = normalizeAliasPhrase(s.source_term);
      const tgt = normalizeAliasPhrase(s.target_term);
      if (src && tgt) tokenMap.set(src, tgt);
    }
  }

  let normalizedName = normalizeAliasPhrase(params.name);
  for (const ps of phraseSynonyms) {
    const src = normalizeAliasPhrase(ps.source_term);
    const tgt = normalizeAliasPhrase(ps.target_term);
    if (!src || !tgt) continue;
    const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    normalizedName = normalizedName.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), tgt);
  }

  const baseTokens = buildCanonicalProductTokens(normalizedName, params.brand, params.unit);
  const mappedSet = new Set<string>();
  for (const tok of baseTokens) {
    const mapped = tokenMap.get(tok) || tok;
    for (const part of mapped.split(/\s+/)) {
      if (part) mappedSet.add(part);
    }
  }
  return Array.from(mappedSet).sort((a, b) => a.localeCompare(b));
}

export function buildSynonymAwareCanonicalKey(params: {
  name: string;
  brand?: string | null;
  unit?: string | null;
  synonyms?: readonly CanonicalTokenSynonym[];
  asOfDate?: string;
}): string {
  return buildSynonymAwareTokens(params).join('|');
}

export function parseJsonObjectSafe<T extends object>(
  raw: string | null | undefined,
  fallback: T
): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // fallback
  }
  return fallback;
}

export function parseJsonArraySafe<T>(raw: string | null | undefined, fallback: T[]): T[] {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed as T[];
  } catch {
    // fallback
  }
  return fallback;
}

export function normalizePackagingHierarchy(
  levels: readonly Partial<CanonicalPackagingLevel>[],
  baseUnitOfMeasure: string
): CanonicalPackagingLevel[] {
  const cleanBase = String(baseUnitOfMeasure || 'unit').trim() || 'unit';
  if (!Array.isArray(levels) || levels.length === 0) {
    return [{ level_name: 'Base Unit', uom: cleanBase, qty_in_base: 1, gtin: null, weight_grams: null }];
  }
  const out: CanonicalPackagingLevel[] = [];
  for (const lvl of levels.slice(0, 8)) {
    const levelName = String(lvl.level_name || '').trim().slice(0, 64);
    const uom = String(lvl.uom || cleanBase).trim().slice(0, 32);
    const qty = Number(lvl.qty_in_base ?? 1);
    if (!levelName || !uom || !Number.isFinite(qty) || qty <= 0) {
      throw new CanonicalCatalogError(
        400,
        'INVALID_PACKAGING_HIERARCHY',
        'Each packaging hierarchy level requires level_name, uom, and qty_in_base > 0.'
      );
    }
    let cleanGtin: string | null = null;
    if (lvl.gtin) {
      const check = validateAndNormalizeGtin(lvl.gtin);
      if (!check.valid) {
        throw new CanonicalCatalogError(
          400,
          'INVALID_PACKAGING_GTIN',
          check.reason || 'Invalid packaging GTIN.'
        );
      }
      cleanGtin = check.gtin;
    }
    const weightGrams =
      lvl.weight_grams !== undefined && lvl.weight_grams !== null && Number.isFinite(Number(lvl.weight_grams))
        ? Math.max(0, Math.round(Number(lvl.weight_grams)))
        : null;
    out.push({
      level_name: levelName,
      uom,
      qty_in_base: Math.round(qty * 1000) / 1000,
      gtin: cleanGtin,
      weight_grams: weightGrams,
    });
  }
  return out;
}

export function normalizeCanonicalImages(
  images: readonly Partial<CanonicalImageAsset>[]
): CanonicalImageAsset[] {
  if (!Array.isArray(images)) return [];
  const out: CanonicalImageAsset[] = [];
  for (const img of images.slice(0, 12)) {
    const url = String(img.url || '').trim();
    if (!url) continue;
    const role =
      img.role === 'primary' || img.role === 'pack' || img.role === 'nutrition' || img.role === 'gallery'
        ? img.role
        : 'gallery';
    out.push({
      url: url.slice(0, 512),
      alt: String(img.alt || 'Product image').trim().slice(0, 160),
      role,
      media_id: img.media_id ? String(img.media_id).trim().slice(0, 96) : null,
      source: img.source ? String(img.source).trim().slice(0, 64) : null,
    });
  }
  return out;
}

export function normalizeSourceProvenance(
  raw: Partial<CanonicalSourceProvenance> | null | undefined,
  defaultSystem = 'maze_admin'
): CanonicalSourceProvenance {
  const confidenceRaw = Number(raw?.confidence_bps ?? 10000);
  const confidenceBps = Number.isFinite(confidenceRaw)
    ? Math.max(0, Math.min(10000, Math.round(confidenceRaw)))
    : 10000;
  return {
    source_system: String(raw?.source_system || defaultSystem).trim().slice(0, 80) || defaultSystem,
    source_ref: raw?.source_ref ? String(raw.source_ref).trim().slice(0, 160) : null,
    imported_at: raw?.imported_at ? String(raw.imported_at).trim().slice(0, 40) : null,
    verified_by: raw?.verified_by ? String(raw.verified_by).trim().slice(0, 96) : null,
    confidence_bps: confidenceBps,
    notes: raw?.notes ? String(raw.notes).trim().slice(0, 240) : null,
  };
}

export interface ItemResolutionInput {
  description: string;
  brand?: string | null;
  unit?: string | null;
  gtin?: string | null;
  seller_identifier?: string | null;
  seller_identifier_type?: string | null;
  listing_type?: CommerceListingType;
  asOfDate?: string;
}

export interface ItemResolutionOutcome {
  matched: boolean;
  canonical_id: string | null;
  match_method:
    | 'EXACT_GTIN'
    | 'EXACT_ALIAS'
    | 'SYNONYM_TOKEN'
    | 'MODERATOR_APPROVED'
    | 'NONE';
  confidence_bps: number;
  normalized_token_key: string;
  normalized_alias_text: string;
  extracted_gtin: string | null;
  needs_moderation: boolean;
  suggested_matches: ModerationSuggestedMatch[];
}

export function resolveItemToCanonicalCatalog(params: {
  input: ItemResolutionInput;
  catalogItems: readonly CanonicalCatalogItem[];
  aliases: readonly CanonicalProductAlias[];
  synonyms: readonly CanonicalTokenSynonym[];
  existingMappings?: readonly CanonicalSellerMapping[];
  autoLinkThresholdBps?: number;
  maxSuggestions?: number;
}): ItemResolutionOutcome {
  const {
    input,
    catalogItems,
    aliases,
    synonyms,
    existingMappings = [],
    autoLinkThresholdBps = 9000,
    maxSuggestions = 5,
  } = params;

  const asOf = input.asOfDate || new Date().toISOString().slice(0, 10);
  const normPhrase = normalizeAliasPhrase(input.description);
  const queryTokens = buildSynonymAwareTokens({
    name: input.description,
    brand: input.brand,
    unit: input.unit,
    synonyms,
    asOfDate: asOf,
  });
  const normTokenKey = queryTokens.join('|');
  const nameOnlyTokens = buildSynonymAwareTokens({
    name: input.description,
    synonyms,
    asOfDate: asOf,
  });
  const nameOnlyKey = nameOnlyTokens.join('|');

  const gtinCheck = input.gtin ? validateAndNormalizeGtin(input.gtin) : null;
  const cleanGtin = gtinCheck?.valid ? gtinCheck.gtin : null;

  const catalogById = new Map(catalogItems.map((c) => [c.id, c]));

  // 1. Exact GTIN match against canonical catalog
  if (cleanGtin) {
    const gtinMatch = catalogItems.find(
      (c) => c.status !== 'ARCHIVED' && (c.gtin === cleanGtin || c.barcode === cleanGtin)
    );
    if (gtinMatch) {
      return {
        matched: true,
        canonical_id: gtinMatch.id,
        match_method: 'EXACT_GTIN',
        confidence_bps: 10000,
        normalized_token_key: normTokenKey,
        normalized_alias_text: normPhrase,
        extracted_gtin: cleanGtin,
        needs_moderation: false,
        suggested_matches: [
          {
            canonical_id: gtinMatch.id,
            standard_name: gtinMatch.standard_name || gtinMatch.name,
            brand: gtinMatch.brand,
            manufacturer: gtinMatch.manufacturer,
            gtin: gtinMatch.gtin,
            unit_of_measure: gtinMatch.unit_of_measure || gtinMatch.unit,
            score_bps: 10000,
            match_reasons: [`Exact GTIN match (${cleanGtin})`],
          },
        ],
      };
    }
  }

  // 2. Existing active seller/partner mapping
  if (input.seller_identifier) {
    const existing = existingMappings.find(
      (m) =>
        m.mapping_status === 'ACTIVE' &&
        m.seller_identifier === input.seller_identifier &&
        (!input.seller_identifier_type || m.seller_identifier_type === input.seller_identifier_type) &&
        (!input.listing_type || m.listing_type === input.listing_type)
    );
    if (existing && catalogById.has(existing.canonical_id)) {
      const cat = catalogById.get(existing.canonical_id)!;
      return {
        matched: true,
        canonical_id: existing.canonical_id,
        match_method: 'MODERATOR_APPROVED',
        confidence_bps: existing.confidence_bps,
        normalized_token_key: normTokenKey,
        normalized_alias_text: normPhrase,
        extracted_gtin: cleanGtin,
        needs_moderation: false,
        suggested_matches: [
          {
            canonical_id: cat.id,
            standard_name: cat.standard_name || cat.name,
            brand: cat.brand,
            manufacturer: cat.manufacturer,
            gtin: cat.gtin,
            unit_of_measure: cat.unit_of_measure || cat.unit,
            score_bps: existing.confidence_bps,
            match_reasons: [`Existing seller mapping (${existing.seller_identifier})`],
          },
        ],
      };
    }
  }

  // 3. Exact Alias or Token-Order-Invariant Alias match ("rice pishori" === "pishori rice")
  const activeAliases = aliases.filter((a) => Number(a.active ?? 1) === 1);
  const exactAlias = activeAliases.find(
    (a) =>
      catalogById.has(a.canonical_id) &&
      (a.normalized_alias_text === normPhrase ||
        (normTokenKey && a.normalized_token_key === normTokenKey) ||
        (nameOnlyKey && a.normalized_token_key === nameOnlyKey))
  );
  if (exactAlias) {
    const cat = catalogById.get(exactAlias.canonical_id)!;
    const isPhraseExact = exactAlias.normalized_alias_text === normPhrase;
    return {
      matched: true,
      canonical_id: cat.id,
      match_method: 'EXACT_ALIAS',
      confidence_bps: isPhraseExact ? 9900 : 9700,
      normalized_token_key: normTokenKey,
      normalized_alias_text: normPhrase,
      extracted_gtin: cleanGtin,
      needs_moderation: false,
      suggested_matches: [
        {
          canonical_id: cat.id,
          standard_name: cat.standard_name || cat.name,
          brand: cat.brand,
          manufacturer: cat.manufacturer,
          gtin: cat.gtin,
          unit_of_measure: cat.unit_of_measure || cat.unit,
          score_bps: isPhraseExact ? 9900 : 9700,
          match_reasons: [
            isPhraseExact
              ? `Exact alias match ("${exactAlias.alias_text}")`
              : `Order-invariant alias match ("${exactAlias.alias_text}")`,
          ],
        },
      ],
    };
  }

  // 4. Score all candidate canonical items by synonym-normalized tokens + brand + unit
  const scored: ModerationSuggestedMatch[] = [];
  const inputBrandNorm = normalizeAliasPhrase(input.brand);
  const inputUnitNorm = normalizeAliasPhrase(input.unit);

  for (const item of catalogItems) {
    if (item.status === 'ARCHIVED') continue;
    const itemTokens = buildSynonymAwareTokens({
      name: item.standard_name || item.name,
      brand: item.brand,
      unit: item.unit_of_measure || item.unit,
      synonyms,
      asOfDate: asOf,
    });
    const itemNameOnlyTokens = buildSynonymAwareTokens({
      name: item.standard_name || item.name,
      synonyms,
      asOfDate: asOf,
    });

    const fullScore = canonicalTokenScore(queryTokens, itemTokens);
    const nameScore = canonicalTokenScore(nameOnlyTokens, itemNameOnlyTokens);
    const bestTokenScore = Math.max(fullScore, nameScore);

    if (bestTokenScore <= 0.15) continue;

    let scoreBps = Math.round(bestTokenScore * 8800);
    const reasons: string[] = [];

    if (normTokenKey && normTokenKey === itemTokens.join('|')) {
      scoreBps = 9600;
      reasons.push('Exact synonym-normalized token match');
    } else if (nameOnlyKey && nameOnlyKey === itemNameOnlyTokens.join('|')) {
      scoreBps = 9200;
      reasons.push('Exact normalized name token match');
    } else {
      reasons.push(`Token overlap (${Math.round(bestTokenScore * 100)}%)`);
    }

    const itemBrandNorm = normalizeAliasPhrase(item.brand);
    if (inputBrandNorm && itemBrandNorm) {
      if (inputBrandNorm === itemBrandNorm) {
        scoreBps = Math.min(9900, scoreBps + 500);
        reasons.push(`Brand match (${item.brand})`);
      } else {
        scoreBps = Math.max(0, scoreBps - 900);
        reasons.push(`Brand differs (${item.brand})`);
      }
    }

    const itemUnitNorm = normalizeAliasPhrase(item.unit_of_measure || item.unit);
    if (inputUnitNorm && itemUnitNorm && inputUnitNorm === itemUnitNorm) {
      scoreBps = Math.min(9900, scoreBps + 300);
      reasons.push(`Unit match (${item.unit_of_measure || item.unit})`);
    }

    if (scoreBps >= 2000) {
      scored.push({
        canonical_id: item.id,
        standard_name: item.standard_name || item.name,
        brand: item.brand,
        manufacturer: item.manufacturer,
        gtin: item.gtin,
        unit_of_measure: item.unit_of_measure || item.unit,
        score_bps: scoreBps,
        match_reasons: reasons,
      });
    }
  }

  scored.sort((a, b) => b.score_bps - a.score_bps || a.standard_name.localeCompare(b.standard_name));
  const suggestions = scored.slice(0, maxSuggestions);
  const top = suggestions[0] || null;

  if (top && top.score_bps >= autoLinkThresholdBps) {
    return {
      matched: true,
      canonical_id: top.canonical_id,
      match_method: 'SYNONYM_TOKEN',
      confidence_bps: top.score_bps,
      normalized_token_key: normTokenKey,
      normalized_alias_text: normPhrase,
      extracted_gtin: cleanGtin,
      needs_moderation: false,
      suggested_matches: suggestions,
    };
  }

  return {
    matched: false,
    canonical_id: null,
    match_method: 'NONE',
    confidence_bps: top ? top.score_bps : 0,
    normalized_token_key: normTokenKey,
    normalized_alias_text: normPhrase,
    extracted_gtin: cleanGtin,
    needs_moderation: true,
    suggested_matches: suggestions,
  };
}

export function validateExternalHttpsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString().slice(0, 512);
  } catch {
    return null;
  }
}

export function resolveListingTypeContract(listingType: CommerceListingType): {
  platformControlledStock: 0 | 1;
  stockControlMode: StockControlMode;
  canReservePlatformStock: boolean;
  canCheckoutOnPlatform: boolean;
  defaultDisclosure: string;
} {
  if (listingType === 'direct_vendor') {
    return {
      platformControlledStock: 1,
      stockControlMode: 'SELLER_POS_CONTROLLED',
      canReservePlatformStock: true,
      canCheckoutOnPlatform: true,
      defaultDisclosure: 'Direct Maze merchant listing · Seller POS inventory',
    };
  }
  if (listingType === 'partner') {
    return {
      platformControlledStock: 0,
      stockControlMode: 'PARTNER_EXTERNAL_UNCONTROLLED',
      canReservePlatformStock: false,
      canCheckoutOnPlatform: false,
      defaultDisclosure:
        'Partner network listing · Availability reported by partner; stock is NOT held or controlled by Maze',
    };
  }
  return {
    platformControlledStock: 0,
    stockControlMode: 'AFFILIATE_REFERRAL_NO_INVENTORY',
    canReservePlatformStock: false,
    canCheckoutOnPlatform: false,
    defaultDisclosure:
      'Affiliate referral link · Fulfilment and stock belong solely to the external merchant',
  };
}

export function buildValidatedNetworkListing(input: CommerceNetworkListingInput): {
  listing_type: CommerceListingType;
  platform_controlled_stock: 0 | 1;
  stock_control_mode: StockControlMode;
  reported_available_qty: number | null;
  external_offer_url: string | null;
  disclosure_text: string;
  price_minor: number;
  promo_price_minor: number | null;
} {
  const listingType = input.listing_type;
  if (
    listingType !== 'direct_vendor' &&
    listingType !== 'partner' &&
    listingType !== 'affiliate'
  ) {
    throw new CanonicalCatalogError(
      400,
      'INVALID_LISTING_TYPE',
      'listing_type must be direct_vendor, partner, or affiliate.'
    );
  }

  const priceMinor = Math.trunc(Number(input.price_minor));
  if (!Number.isFinite(priceMinor) || priceMinor < 0) {
    throw new CanonicalCatalogError(400, 'INVALID_PRICE_MINOR', 'price_minor must be a non-negative integer.');
  }

  const promoMinor =
    input.promo_price_minor !== undefined && input.promo_price_minor !== null
      ? Math.trunc(Number(input.promo_price_minor))
      : null;
  if (promoMinor !== null && (!Number.isFinite(promoMinor) || promoMinor < 0 || promoMinor >= priceMinor)) {
    throw new CanonicalCatalogError(
      400,
      'INVALID_PROMO_PRICE_MINOR',
      'promo_price_minor must be >= 0 and strictly less than price_minor.'
    );
  }

  const contract = resolveListingTypeContract(listingType);
  const cleanExternalUrl = input.external_offer_url
    ? validateExternalHttpsUrl(input.external_offer_url)
    : null;

  if (listingType === 'affiliate' && !cleanExternalUrl) {
    throw new CanonicalCatalogError(
      400,
      'MISSING_AFFILIATE_URL',
      'Affiliate listings require a valid external_offer_url.'
    );
  }

  // Never store/present controlled inventory quantities for affiliate referrals;
  // for partners, keep reported_available_qty clearly tagged as external/uncontrolled.
  let reportedQty: number | null = null;
  if (listingType === 'direct_vendor' || listingType === 'partner') {
    if (
      input.reported_available_qty !== undefined &&
      input.reported_available_qty !== null &&
      Number.isFinite(Number(input.reported_available_qty))
    ) {
      reportedQty = Math.max(0, Math.round(Number(input.reported_available_qty) * 1000) / 1000);
    }
  }

  return {
    listing_type: listingType,
    platform_controlled_stock: contract.platformControlledStock,
    stock_control_mode: contract.stockControlMode,
    reported_available_qty: reportedQty,
    external_offer_url: cleanExternalUrl,
    disclosure_text: contract.defaultDisclosure,
    price_minor: priceMinor,
    promo_price_minor: promoMinor,
  };
}

export function presentNetworkOffer(row: {
  id: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  seller_mapping_id?: string | null;
  listing_type: CommerceListingType;
  partner_code?: string | null;
  seller_identifier: string;
  seller_description: string;
  shop_name: string;
  county?: string | null;
  town?: string | null;
  currency?: string | null;
  price_minor: number;
  promo_price_minor?: number | null;
  reported_available_qty?: number | null;
  external_offer_url?: string | null;
  disclosure_text?: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  updated_at: string;
}): PresentedNetworkOffer {
  const contract = resolveListingTypeContract(row.listing_type);
  const isDirect = row.listing_type === 'direct_vendor';
  const qty =
    row.listing_type === 'affiliate'
      ? null
      : row.reported_available_qty !== undefined && row.reported_available_qty !== null
        ? Math.max(0, Number(row.reported_available_qty))
        : null;

  let stockDisclosureLabel: string;
  if (isDirect) {
    if (qty === null) {
      stockDisclosureLabel = 'Direct Seller Stock';
    } else if (qty <= 0) {
      stockDisclosureLabel = 'Out of Stock at Seller';
    } else if (qty <= 5) {
      stockDisclosureLabel = `Low Seller Stock (${qty} left)`;
    } else {
      stockDisclosureLabel = `In Stock (${qty} available)`;
    }
  } else if (row.listing_type === 'partner') {
    stockDisclosureLabel =
      qty !== null && qty > 0
        ? `Partner-reported (${qty} est. — external stock)`
        : 'Partner availability · External merchant stock';
  } else {
    stockDisclosureLabel = 'External merchant link · Stock not controlled by Maze';
  }

  return {
    id: row.id,
    business_id: row.business_id,
    branch_id: row.branch_id,
    canonical_id: row.canonical_id,
    seller_mapping_id: row.seller_mapping_id ?? null,
    listing_type: row.listing_type,
    partner_code: row.partner_code ?? null,
    seller_identifier: row.seller_identifier,
    seller_description: row.seller_description,
    shop_name: row.shop_name,
    county: row.county ?? null,
    town: row.town ?? null,
    currency: row.currency || 'KES',
    price_minor: Math.trunc(Number(row.price_minor || 0)),
    promo_price_minor:
      row.promo_price_minor !== undefined && row.promo_price_minor !== null
        ? Math.trunc(Number(row.promo_price_minor))
        : null,
    // Security/honesty invariant: partner & affiliate NEVER present platform-controlled inventory.
    platform_controlled_stock: isDirect,
    stock_control_mode: contract.stockControlMode,
    can_reserve_platform_stock: contract.canReservePlatformStock,
    can_checkout_on_platform: contract.canCheckoutOnPlatform,
    reported_available_qty: qty,
    stock_disclosure_label: stockDisclosureLabel,
    disclosure_text: row.disclosure_text || contract.defaultDisclosure,
    external_offer_url: row.external_offer_url ?? null,
    status: row.status,
    updated_at: row.updated_at,
  };
}
