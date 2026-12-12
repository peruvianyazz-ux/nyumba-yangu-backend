import { estimateKenyaCorridorFare } from '../kenyaTransportRoutes.ts';
import { estimateDistanceBetweenLocationsKm } from '../kenyaLocations.ts';
import { isAdLive, sortLiveAds } from '../summaryCore.ts';
import type { SponsoredAd, TransportMode, VendorListing } from '../types.ts';
import type {
  AvailabilityStatus,
  BasketDemandItemV2,
  BasketLineMatchV2,
  BasketOptimizeResponseV2,
  BasketPlanOptionV2,
  BasketTransportLeg,
  CanonicalSubstituteRecord,
  EvaluatedAlertTrigger,
  FreshnessTier,
  PriceAlertRecord,
  PriceFreshnessAssessment,
  PriceHistoryPoint,
  PriceHistorySummary,
  PriceIntelligenceRuleKey,
  PriceIntelligenceRuleRecord,
  PriceObservationRecord,
  RawMarketOfferInput,
  ResolvedPriceIntelligenceConfig,
  ScoredMarketOffer,
  SponsoredPlacementItem,
  SubstituteSuggestion,
  TripJustificationAnalysis,
} from './types.ts';

// Fallback rules marked NEEDS_VERIFICATION when no DB row has been loaded (e.g. offline mode).
// Production Worker queries price_intelligence_rules effective-dated rows first.
export const UNVERIFIED_FALLBACK_RULES: Record<PriceIntelligenceRuleKey, number> = {
  FRESHNESS_LIVE_MAX_HOURS: 24,
  FRESHNESS_FRESH_MAX_HOURS: 72,
  FRESHNESS_AGING_MAX_HOURS: 168,
  FRESHNESS_STALE_CUTOFF_HOURS: 720,
  FRESHNESS_AGING_PENALTY_BPS: 400,
  FRESHNESS_STALE_PENALTY_BPS: 1200,
  FRESHNESS_EXPIRED_PENALTY_BPS: 2500,
  MIN_SPLIT_NET_SAVINGS_MINOR: 5000,
  EXTRA_STOP_TIME_OVERHEAD_MINOR: 3000,
  ALERT_COOLDOWN_MINUTES: 360,
  ALERT_MIN_DROP_BPS: 300,
};

export function formatMinorKes(minor: number): string {
  const kes = Math.round(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: kes % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function kesToMinor(kes: number): number {
  if (!Number.isFinite(kes) || kes < 0) return 0;
  return Math.round(kes * 100);
}

export function minorToKes(minor: number): number {
  if (!Number.isFinite(minor)) return 0;
  return Math.round(minor) / 100;
}

export function normalizeMatchKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeMatchWords(raw: string): string[] {
  return normalizeMatchKey(raw)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

export function resolveEffectivePriceIntelligenceConfig(
  rows: readonly PriceIntelligenceRuleRecord[],
  opts?: {
    business_id?: string;
    branch_id?: string;
    as_of_date?: string;
  }
): ResolvedPriceIntelligenceConfig {
  const asOf = (opts?.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const businessId = opts?.business_id || '*';
  const branchId = opts?.branch_id || '*';

  const keys = Object.keys(UNVERIFIED_FALLBACK_RULES) as PriceIntelligenceRuleKey[];
  const picked = new Map<PriceIntelligenceRuleKey, PriceIntelligenceRuleRecord>();

  for (const key of keys) {
    const candidates = (rows || []).filter((r) => {
      if (Number(r.active ?? 1) !== 1) return false;
      if (r.rule_key !== key) return false;
      const from = (r.effective_from || '').slice(0, 10);
      const to = r.effective_to ? r.effective_to.slice(0, 10) : null;
      if (from && from > asOf) return false;
      if (to && to < asOf) return false;
      const bizMatch = r.business_id === businessId || r.business_id === '*';
      const brMatch = r.branch_id === branchId || r.branch_id === '*';
      return bizMatch && brMatch;
    });

    candidates.sort((a, b) => {
      const specA =
        (a.business_id === businessId ? 2 : 0) + (a.branch_id === branchId ? 1 : 0);
      const specB =
        (b.business_id === businessId ? 2 : 0) + (b.branch_id === branchId ? 1 : 0);
      if (specB !== specA) return specB - specA;
      return String(b.effective_from).localeCompare(String(a.effective_from));
    });

    if (candidates[0]) {
      picked.set(key, candidates[0]);
    }
  }

  const getVal = (key: PriceIntelligenceRuleKey): number => {
    const row = picked.get(key);
    return row ? Math.max(0, Math.trunc(Number(row.value_int))) : UNVERIFIED_FALLBACK_RULES[key];
  };

  const allVerified =
    picked.size === keys.length &&
    Array.from(picked.values()).every((r) => r.verification_status === 'VERIFIED');

  return {
    live_max_hours: Math.max(1, getVal('FRESHNESS_LIVE_MAX_HOURS')),
    fresh_max_hours: Math.max(2, getVal('FRESHNESS_FRESH_MAX_HOURS')),
    aging_max_hours: Math.max(4, getVal('FRESHNESS_AGING_MAX_HOURS')),
    stale_cutoff_hours: Math.max(8, getVal('FRESHNESS_STALE_CUTOFF_HOURS')),
    aging_penalty_bps: getVal('FRESHNESS_AGING_PENALTY_BPS'),
    stale_penalty_bps: getVal('FRESHNESS_STALE_PENALTY_BPS'),
    expired_penalty_bps: getVal('FRESHNESS_EXPIRED_PENALTY_BPS'),
    min_split_net_savings_minor: getVal('MIN_SPLIT_NET_SAVINGS_MINOR'),
    extra_stop_time_overhead_minor: getVal('EXTRA_STOP_TIME_OVERHEAD_MINOR'),
    alert_cooldown_minutes: Math.max(1, getVal('ALERT_COOLDOWN_MINUTES')),
    alert_min_drop_bps: getVal('ALERT_MIN_DROP_BPS'),
    verification_status: allVerified ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    resolved_from_db: picked.size > 0,
  };
}

function formatAgeShort(ageHours: number): string {
  if (ageHours < 1) return `${Math.max(1, Math.round(ageHours * 60))}m ago`;
  if (ageHours < 48) return `${Math.round(ageHours)}h ago`;
  const days = Math.round(ageHours / 24);
  return `${days}d ago`;
}

export function assessPriceFreshness(params: {
  quoted_price_minor: number;
  last_updated_at: string;
  as_of_iso?: string;
  config: ResolvedPriceIntelligenceConfig;
}): PriceFreshnessAssessment {
  const quoted = Math.max(0, Math.trunc(Number(params.quoted_price_minor || 0)));
  const asOfMs = Date.parse(params.as_of_iso || new Date().toISOString()) || Date.now();
  const parsedUpdatedMs = Date.parse(params.last_updated_at || '');
  const updatedMs = Number.isFinite(parsedUpdatedMs) ? parsedUpdatedMs : asOfMs - 365 * 86_400_000;
  const ageHours = Math.max(0, (asOfMs - updatedMs) / 3_600_000);

  const liveMax = params.config.live_max_hours;
  const freshMax = Math.max(liveMax + 1, params.config.fresh_max_hours);
  const agingMax = Math.max(freshMax + 1, params.config.aging_max_hours);
  const staleMax = Math.max(agingMax + 1, params.config.stale_cutoff_hours);

  let tier: FreshnessTier;
  let scoreBps: number;
  let penaltyBps: number;

  if (ageHours <= liveMax) {
    tier = 'LIVE';
    scoreBps = Math.round(10000 - (ageHours / liveMax) * 500);
    penaltyBps = 0;
  } else if (ageHours <= freshMax) {
    tier = 'FRESH';
    scoreBps = Math.round(9500 - ((ageHours - liveMax) / (freshMax - liveMax)) * 1500);
    penaltyBps = 0;
  } else if (ageHours <= agingMax) {
    tier = 'AGING';
    scoreBps = Math.round(8000 - ((ageHours - freshMax) / (agingMax - freshMax)) * 2500);
    penaltyBps = params.config.aging_penalty_bps;
  } else if (ageHours <= staleMax) {
    tier = 'STALE';
    scoreBps = Math.round(5500 - ((ageHours - agingMax) / (staleMax - agingMax)) * 3500);
    penaltyBps = params.config.stale_penalty_bps;
  } else {
    tier = 'EXPIRED';
    const extraFactor = Math.min(1, (ageHours - staleMax) / staleMax);
    scoreBps = Math.max(500, Math.round(2000 - extraFactor * 1500));
    penaltyBps = params.config.expired_penalty_bps;
  }

  scoreBps = Math.max(500, Math.min(10000, scoreBps));
  const adjustedPriceMinor = quoted + Math.round((quoted * penaltyBps) / 10000);
  const ageStr = Number.isFinite(parsedUpdatedMs) ? formatAgeShort(ageHours) : 'Unknown date';
  const tierLabel =
    tier === 'LIVE'
      ? `Live (${ageStr})`
      : tier === 'FRESH'
        ? `Fresh (${ageStr})`
        : tier === 'AGING'
          ? `Aging (${ageStr}) · +${(penaltyBps / 100).toFixed(0)}% uncertainty`
          : tier === 'STALE'
            ? `Stale (${ageStr}) · +${(penaltyBps / 100).toFixed(0)}% discount penalty`
            : `Expired (${ageStr}) · +${(penaltyBps / 100).toFixed(0)}% stale penalty`;

  return {
    score_bps: scoreBps,
    tier,
    age_hours: Math.round(ageHours * 10) / 10,
    penalty_bps: penaltyBps,
    quoted_price_minor: quoted,
    freshness_adjusted_price_minor: adjustedPriceMinor,
    last_updated_at: params.last_updated_at || '',
    freshness_label: tierLabel,
  };
}

export function deriveAvailabilityStatus(opts: {
  listing_type: RawMarketOfferInput['listing_type'];
  reported_available_qty?: number | null;
  explicit_status?: AvailabilityStatus;
}): { status: AvailabilityStatus; label: string; platform_controlled_stock: boolean } {
  if (opts.listing_type === 'affiliate') {
    return {
      status: 'EXTERNAL_UNCONTROLLED',
      label: 'External merchant (stock not controlled by Maze)',
      platform_controlled_stock: false,
    };
  }
  if (opts.listing_type === 'partner') {
    if (opts.reported_available_qty !== null && opts.reported_available_qty !== undefined && opts.reported_available_qty <= 0) {
      return {
        status: 'OUT_OF_STOCK',
        label: 'Partner reported out of stock',
        platform_controlled_stock: false,
      };
    }
    const qtyLabel =
      opts.reported_available_qty !== null && opts.reported_available_qty !== undefined
        ? `Partner reported (~${opts.reported_available_qty})`
        : 'Partner reported availability';
    return {
      status: 'PARTNER_REPORTED',
      label: qtyLabel,
      platform_controlled_stock: false,
    };
  }

  if (opts.explicit_status === 'OUT_OF_STOCK') {
    return { status: 'OUT_OF_STOCK', label: 'Out of Stock', platform_controlled_stock: true };
  }
  if (opts.explicit_status === 'LOW_STOCK') {
    return {
      status: 'LOW_STOCK',
      label:
        opts.reported_available_qty !== null && opts.reported_available_qty !== undefined
          ? `Low stock (${Math.max(1, Math.floor(opts.reported_available_qty))} left)`
          : 'Few left',
      platform_controlled_stock: true,
    };
  }
  if (
    opts.reported_available_qty !== null &&
    opts.reported_available_qty !== undefined
  ) {
    if (opts.reported_available_qty <= 0) {
      return { status: 'OUT_OF_STOCK', label: 'Out of Stock', platform_controlled_stock: true };
    }
    if (opts.reported_available_qty <= 5) {
      return {
        status: 'LOW_STOCK',
        label: `Low stock (${Math.floor(opts.reported_available_qty)} left)`,
        platform_controlled_stock: true,
      };
    }
    return {
      status: 'IN_STOCK',
      label: `In stock (${Math.floor(opts.reported_available_qty)} available)`,
      platform_controlled_stock: true,
    };
  }

  return {
    status: opts.explicit_status || 'IN_STOCK',
    label: 'In Stock (Verified POS)',
    platform_controlled_stock: true,
  };
}

export function scoreMarketOffer(
  raw: RawMarketOfferInput,
  config: ResolvedPriceIntelligenceConfig,
  asOfIso?: string
): ScoredMarketOffer {
  const priceMinor = Math.max(0, Math.trunc(Number(raw.price_minor || 0)));
  const promoMinor =
    raw.promo_price_minor !== null && raw.promo_price_minor !== undefined && raw.promo_price_minor > 0
      ? Math.trunc(Number(raw.promo_price_minor))
      : null;
  const effectiveMinor =
    promoMinor !== null && (priceMinor === 0 || promoMinor < priceMinor) ? promoMinor : priceMinor;

  const avail = deriveAvailabilityStatus({
    listing_type: raw.listing_type,
    reported_available_qty: raw.reported_available_qty,
    explicit_status: raw.availability_status,
  });

  const freshness = assessPriceFreshness({
    quoted_price_minor: effectiveMinor,
    last_updated_at: raw.last_updated_at,
    as_of_iso: asOfIso,
    config,
  });

  const isSponsored = Boolean(raw.is_sponsored);

  return {
    id: raw.id,
    canonical_id: raw.canonical_id,
    product_name: raw.product_name,
    brand: raw.brand ?? null,
    unit: raw.unit || 'unit(s)',
    category: raw.category ?? null,
    business_id: raw.business_id,
    branch_id: raw.branch_id || 'main',
    shop_name: raw.shop_name,
    county: raw.county ?? null,
    town: raw.town ?? null,
    listing_type: raw.listing_type,
    price_minor: priceMinor,
    promo_price_minor: promoMinor,
    effective_price_minor: effectiveMinor,
    availability_status: avail.status,
    availability_label: avail.label,
    reported_available_qty:
      raw.reported_available_qty !== null && raw.reported_available_qty !== undefined
        ? Number(raw.reported_available_qty)
        : null,
    platform_controlled_stock:
      raw.platform_controlled_stock ?? avail.platform_controlled_stock,
    last_updated_at: raw.last_updated_at,
    freshness,
    is_sponsored: isSponsored,
    sponsored_label: isSponsored ? 'Sponsored' : null,
    external_offer_url: raw.external_offer_url ?? null,
  };
}

/**
 * Strictly organic comparison ordering:
 * 1) Available offers always rank before OUT_OF_STOCK offers.
 * 2) Freshness-adjusted price (or raw effective price) ascending — NEVER influenced by is_sponsored.
 * 3) Higher freshness score tie-breaker.
 * 4) Deterministic shop name + id tie-breaker.
 */
export function sortOffersOrganically(
  offers: readonly ScoredMarketOffer[],
  mode: 'freshness_adjusted_price' | 'raw_price' | 'freshest' = 'freshness_adjusted_price'
): ScoredMarketOffer[] {
  return [...offers].sort((a, b) => {
    const aOut = a.availability_status === 'OUT_OF_STOCK' ? 1 : 0;
    const bOut = b.availability_status === 'OUT_OF_STOCK' ? 1 : 0;
    if (aOut !== bOut) return aOut - bOut;

    if (mode === 'freshest') {
      if (b.freshness.score_bps !== a.freshness.score_bps) {
        return b.freshness.score_bps - a.freshness.score_bps;
      }
      return a.effective_price_minor - b.effective_price_minor;
    }

    const priceA =
      mode === 'raw_price'
        ? a.effective_price_minor
        : a.freshness.freshness_adjusted_price_minor;
    const priceB =
      mode === 'raw_price'
        ? b.effective_price_minor
        : b.freshness.freshness_adjusted_price_minor;
    if (priceA !== priceB) return priceA - priceB;

    if (b.freshness.score_bps !== a.freshness.score_bps) {
      return b.freshness.score_bps - a.freshness.score_bps;
    }

    const shopCmp = a.shop_name.localeCompare(b.shop_name);
    if (shopCmp !== 0) return shopCmp;
    return a.id.localeCompare(b.id);
  });
}

export function summarizePriceHistory(
  canonicalId: string,
  observations: readonly PriceObservationRecord[]
): PriceHistorySummary {
  const sorted = [...observations].sort((a, b) =>
    String(a.observed_at).localeCompare(String(b.observed_at))
  );
  if (sorted.length === 0) {
    return {
      canonical_id: canonicalId,
      observation_count: 0,
      currency: 'KES',
      latest_price_minor: null,
      min_price_minor: null,
      max_price_minor: null,
      median_price_minor: null,
      avg_price_minor: null,
      change_pct_bps: 0,
      trend_direction: 'FLAT',
      latest_observed_at: null,
      points: [],
    };
  }

  const prices = sorted.map((p) => Math.max(0, Math.trunc(p.effective_price_minor)));
  const sortedAsc = [...prices].sort((a, b) => a - b);
  const minMinor = sortedAsc[0];
  const maxMinor = sortedAsc[sortedAsc.length - 1];
  const mid = Math.floor(sortedAsc.length / 2);
  const medianMinor =
    sortedAsc.length % 2 === 1
      ? sortedAsc[mid]
      : Math.round((sortedAsc[mid - 1] + sortedAsc[mid]) / 2);
  const avgMinor = Math.round(prices.reduce((s, v) => s + v, 0) / prices.length);

  const firstMinor = prices[0];
  const latest = sorted[sorted.length - 1];
  const latestMinor = prices[prices.length - 1];
  const changeBps =
    firstMinor > 0 ? Math.round(((latestMinor - firstMinor) / firstMinor) * 10000) : 0;

  let trendDirection: 'UP' | 'DOWN' | 'FLAT' = 'FLAT';
  if (changeBps >= 100) trendDirection = 'UP';
  else if (changeBps <= -100) trendDirection = 'DOWN';

  const points: PriceHistoryPoint[] = sorted.map((o) => ({
    id: o.id,
    observed_at: o.observed_at,
    shop_name: o.shop_name,
    county: o.county ?? null,
    town: o.town ?? null,
    listing_type: o.listing_type,
    price_minor: o.price_minor,
    promo_price_minor: o.promo_price_minor ?? null,
    effective_price_minor: o.effective_price_minor,
    availability_status: o.availability_status,
    source_kind: o.source_kind,
  }));

  return {
    canonical_id: canonicalId,
    observation_count: sorted.length,
    currency: latest.currency || 'KES',
    latest_price_minor: latestMinor,
    min_price_minor: minMinor,
    max_price_minor: maxMinor,
    median_price_minor: medianMinor,
    avg_price_minor: avgMinor,
    change_pct_bps: changeBps,
    trend_direction: trendDirection,
    latest_observed_at: latest.observed_at,
    points,
  };
}

export function buildSubstitutionSuggestions(params: {
  canonical_id: string;
  target_name: string;
  target_category?: string | null;
  target_unit?: string | null;
  reference_price_minor?: number | null;
  db_substitutes: readonly CanonicalSubstituteRecord[];
  candidate_offers: readonly ScoredMarketOffer[];
  as_of_date?: string;
  limit?: number;
}): SubstituteSuggestion[] {
  const asOfDate = (params.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const limit = Math.max(1, Math.min(10, params.limit || 5));

  // Best organic available offer per canonical_id
  const bestByCanonical = new Map<string, ScoredMarketOffer>();
  const availableOffers = sortOffersOrganically(
    params.candidate_offers.filter((o) => o.availability_status !== 'OUT_OF_STOCK'),
    'freshness_adjusted_price'
  );
  for (const offer of availableOffers) {
    if (!bestByCanonical.has(offer.canonical_id)) {
      bestByCanonical.set(offer.canonical_id, offer);
    }
  }

  const out: SubstituteSuggestion[] = [];
  const seenCanon = new Set<string>([params.canonical_id]);

  // 1. Curated effective-dated DB substitutes (forward & bidirectional reverse)
  for (const sub of params.db_substitutes || []) {
    if (!sub.active) continue;
    const from = (sub.effective_from || '').slice(0, 10);
    const to = sub.effective_to ? sub.effective_to.slice(0, 10) : null;
    if (from && from > asOfDate) continue;
    if (to && to < asOfDate) continue;

    let subCanonId: string | null = null;
    let convMilli = Math.max(1, Math.trunc(sub.unit_conversion_factor_milli || 1000));
    if (sub.canonical_id === params.canonical_id) {
      subCanonId = sub.substitute_canonical_id;
    } else if (Boolean(sub.bidirectional) && sub.substitute_canonical_id === params.canonical_id) {
      subCanonId = sub.canonical_id;
      convMilli = Math.max(1, Math.round((1000 * 1000) / convMilli));
    }
    if (!subCanonId || seenCanon.has(subCanonId)) continue;
    seenCanon.add(subCanonId);

    const bestOffer = bestByCanonical.get(subCanonId) || null;
    const normPriceMinor = bestOffer
      ? Math.round((bestOffer.effective_price_minor * 1000) / convMilli)
      : null;
    const savingsMinor =
      normPriceMinor !== null &&
      params.reference_price_minor !== null &&
      params.reference_price_minor !== undefined &&
      params.reference_price_minor > 0
        ? params.reference_price_minor - normPriceMinor
        : null;

    out.push({
      canonical_id: params.canonical_id,
      substitute_canonical_id: subCanonId,
      standard_name:
        sub.substitute_standard_name || bestOffer?.product_name || subCanonId,
      brand: sub.substitute_brand ?? bestOffer?.brand ?? null,
      unit_of_measure: sub.substitute_unit || bestOffer?.unit || 'unit(s)',
      relation_type: sub.relation_type,
      unit_conversion_factor_milli: convMilli,
      similarity_bps: Math.max(0, Math.min(10000, Math.trunc(sub.similarity_bps || 8000))),
      reason: sub.reason || 'Curated product equivalent',
      verification_status: sub.verification_status,
      best_offer: bestOffer,
      unit_normalized_price_minor: normPriceMinor,
      estimated_savings_minor: savingsMinor,
    });
  }

  // 2. Fallback token/category similarity substitutes from live available offers
  const targetTokens = new Set(tokenizeMatchWords(params.target_name));
  const targetCat = normalizeMatchKey(params.target_category || '');
  if (out.length < limit && targetTokens.size > 0) {
    const scoredAuto: Array<{
      canonical_id: string;
      offer: ScoredMarketOffer;
      similarity_bps: number;
    }> = [];

    for (const [canonId, offer] of bestByCanonical.entries()) {
      if (seenCanon.has(canonId)) continue;
      const offerCat = normalizeMatchKey(offer.category || '');
      const sameCat = Boolean(targetCat && offerCat && offerCat === targetCat);
      const candTokens = tokenizeMatchWords(`${offer.product_name} ${offer.brand || ''}`);
      let overlap = 0;
      for (const t of candTokens) {
        if (targetTokens.has(t)) overlap += 1;
      }
      if (overlap === 0 && !sameCat) continue;
      const unionSize = new Set([...targetTokens, ...candTokens]).size || 1;
      const jaccardBps = Math.round((overlap / unionSize) * 10000);
      const similarityBps = Math.min(9200, jaccardBps + (sameCat ? 2500 : 0));
      if (similarityBps < 4500) continue;
      scoredAuto.push({ canonical_id: canonId, offer, similarity_bps: similarityBps });
    }

    scoredAuto.sort((a, b) => {
      if (b.similarity_bps !== a.similarity_bps) return b.similarity_bps - a.similarity_bps;
      return (
        a.offer.freshness.freshness_adjusted_price_minor -
        b.offer.freshness.freshness_adjusted_price_minor
      );
    });

    for (const cand of scoredAuto) {
      if (out.length >= limit) break;
      seenCanon.add(cand.canonical_id);
      const normPrice = cand.offer.effective_price_minor;
      const savingsMinor =
        params.reference_price_minor && params.reference_price_minor > 0
          ? params.reference_price_minor - normPrice
          : null;
      out.push({
        canonical_id: params.canonical_id,
        substitute_canonical_id: cand.canonical_id,
        standard_name: cand.offer.product_name,
        brand: cand.offer.brand,
        unit_of_measure: cand.offer.unit,
        relation_type: targetCat && normalizeMatchKey(cand.offer.category || '') === targetCat
          ? 'CATEGORY_EQUIVALENT'
          : 'ALTERNATIVE_BRAND',
        unit_conversion_factor_milli: 1000,
        similarity_bps: cand.similarity_bps,
        reason: 'Similar category & product terms',
        verification_status: 'NEEDS_VERIFICATION',
        best_offer: cand.offer,
        unit_normalized_price_minor: normPrice,
        estimated_savings_minor: savingsMinor,
      });
    }
  }

  return out
    .sort((a, b) => {
      if (b.similarity_bps !== a.similarity_bps) return b.similarity_bps - a.similarity_bps;
      return (
        (a.unit_normalized_price_minor ?? Number.MAX_SAFE_INTEGER) -
        (b.unit_normalized_price_minor ?? Number.MAX_SAFE_INTEGER)
      );
    })
    .slice(0, limit);
}

export function buildSponsoredPlacementsFromInput(params: {
  ads?: readonly SponsoredAd[];
  sponsoredOffers?: readonly ScoredMarketOffer[];
}): SponsoredPlacementItem[] {
  const out: SponsoredPlacementItem[] = [];
  const seen = new Set<string>();

  for (const ad of sortLiveAds((params.ads || []).filter((a) => isAdLive(a)))) {
    if (seen.has(`ad:${ad.id}`)) continue;
    seen.add(`ad:${ad.id}`);
    out.push({
      id: `ad:${ad.id}`,
      title: ad.title,
      sponsor_name: ad.shop_name || ad.sponsor,
      product_name: ad.title,
      county: ad.county ?? null,
      town: ad.town ?? null,
      price_minor:
        typeof ad.original_price_kes === 'number' && ad.original_price_kes > 0
          ? kesToMinor(ad.original_price_kes)
          : null,
      promo_price_minor:
        typeof ad.promo_price_kes === 'number' && ad.promo_price_kes > 0
          ? kesToMinor(ad.promo_price_kes)
          : null,
      link_url: ad.link_url || null,
      is_sponsored: true,
      sponsored_label: 'Sponsored',
      disclosure: 'Sponsored placement — does not influence organic price rankings.',
    });
  }

  for (const offer of params.sponsoredOffers || []) {
    if (!offer.is_sponsored) continue;
    if (seen.has(`off:${offer.id}`)) continue;
    seen.add(`off:${offer.id}`);
    out.push({
      id: `off:${offer.id}`,
      title: `${offer.product_name} · ${offer.shop_name}`,
      sponsor_name: offer.shop_name,
      product_name: offer.product_name,
      canonical_id: offer.canonical_id,
      county: offer.county,
      town: offer.town,
      price_minor: offer.price_minor,
      promo_price_minor: offer.promo_price_minor,
      link_url: offer.external_offer_url,
      is_sponsored: true,
      sponsored_label: 'Sponsored',
      disclosure: 'Sponsored merchant listing — sorted separately from organic rankings.',
    });
  }

  return out;
}

function buildTransportLeg(params: {
  fromLabel: string;
  toLabel: string;
  fromCounty: string;
  fromTown: string;
  toCounty: string;
  toTown: string;
  mode: TransportMode;
}): BasketTransportLeg {
  const samePlace =
    normalizeMatchKey(params.fromLabel) === normalizeMatchKey(params.toLabel) &&
    normalizeMatchKey(params.fromCounty) === normalizeMatchKey(params.toCounty) &&
    normalizeMatchKey(params.fromTown) === normalizeMatchKey(params.toTown);

  if (samePlace) {
    return {
      from_label: params.fromLabel,
      to_label: params.toLabel,
      from_county: params.fromCounty,
      from_town: params.fromTown,
      to_county: params.toCounty,
      to_town: params.toTown,
      mode: params.mode,
      distance_km: 0,
      fare_minor: 0,
      operator_hint: 'Already at stop',
      is_exact_corridor: false,
    };
  }

  const est = estimateKenyaCorridorFare({
    originCounty: params.fromCounty,
    originTown: params.fromTown,
    destinationCounty: params.toCounty,
    destinationTown: params.toTown,
    mode: params.mode,
  });

  return {
    from_label: params.fromLabel,
    to_label: params.toLabel,
    from_county: params.fromCounty,
    from_town: params.fromTown,
    to_county: params.toCounty,
    to_town: params.toTown,
    mode: est.mode,
    distance_km: est.distanceKm,
    fare_minor: kesToMinor(est.oneWayFareKes),
    operator_hint: est.operatorHint,
    is_exact_corridor: est.isExactCorridor,
  };
}

function scoreDirectMatchForDemand(demand: BasketDemandItemV2, offer: ScoredMarketOffer): number {
  if (demand.canonical_id && offer.canonical_id === demand.canonical_id) {
    return 100;
  }
  const dKey = normalizeMatchKey(demand.product);
  const oKey = normalizeMatchKey(offer.product_name);
  if (!dKey || !oKey) return 0;
  if (dKey === oKey) return 96;
  if (oKey.includes(dKey) || dKey.includes(oKey)) return 82;

  const dTokens = tokenizeMatchWords(demand.product);
  const oTokens = new Set(tokenizeMatchWords(`${offer.product_name} ${offer.brand || ''}`));
  if (dTokens.length === 0) return 0;
  let hits = 0;
  for (const t of dTokens) {
    if (oTokens.has(t)) hits += 1;
  }
  const ratio = hits / dTokens.length;
  if (hits >= 1 && ratio >= 0.5) {
    return Math.round(ratio * 74);
  }
  return 0;
}

export function vendorListingToRawOffer(listing: VendorListing): RawMarketOfferInput {
  const units = Number(listing.units_remaining ?? 0);
  const status: AvailabilityStatus =
    units <= 0 ? 'OUT_OF_STOCK' : units <= 5 ? 'LOW_STOCK' : 'IN_STOCK';
  const canonId =
    listing.canonical_id ||
    listing.canonical_key ||
    normalizeMatchKey(`${listing.product} ${listing.unit || ''}`) ||
    listing.id;

  return {
    id: listing.id,
    canonical_id: canonId,
    product_name: listing.product,
    brand: listing.brand || null,
    unit: listing.unit || 'unit(s)',
    category: listing.business_type || listing.category || null,
    business_id: listing.vendor_uid,
    branch_id: 'main',
    shop_name: listing.shop_name,
    county: listing.county,
    town: listing.town,
    listing_type: listing.listing_type || 'direct_vendor',
    price_minor: kesToMinor(Number(listing.price || 0)),
    promo_price_minor:
      typeof listing.promo_price === 'number' && listing.promo_price > 0
        ? kesToMinor(listing.promo_price)
        : null,
    availability_status: status,
    reported_available_qty: Number.isFinite(units) ? units : null,
    platform_controlled_stock: listing.platform_controlled_stock !== false,
    last_updated_at:
      listing.last_price_verified_at || listing.updated || new Date().toISOString(),
    is_sponsored: Boolean(listing.is_sponsored),
    external_offer_url: listing.affiliate_url || null,
  };
}

export function optimizeBasketV2(params: {
  demand_items: readonly BasketDemandItemV2[];
  offers: readonly RawMarketOfferInput[];
  substitutes?: readonly CanonicalSubstituteRecord[];
  ads?: readonly SponsoredAd[];
  origin?: { county?: string | null; town?: string | null } | null;
  transport_mode?: TransportMode;
  max_distance_km?: number;
  rules?: readonly PriceIntelligenceRuleRecord[];
  as_of_iso?: string;
  limit?: number;
}): BasketOptimizeResponseV2 {
  const asOfIso = params.as_of_iso || new Date().toISOString();
  const asOfDate = asOfIso.slice(0, 10);
  const transportMode: TransportMode = params.transport_mode || 'matatu';
  const config = resolveEffectivePriceIntelligenceConfig(params.rules || [], {
    business_id: '*',
    branch_id: '*',
    as_of_date: asOfDate,
  });

  const demandItems = (params.demand_items || []).filter(
    (d) => d && String(d.product || '').trim().length > 0
  );

  const scoredAll = (params.offers || []).map((raw) => scoreMarketOffer(raw, config, asOfIso));
  const sponsoredPlacements = buildSponsoredPlacementsFromInput({
    ads: params.ads,
    sponsoredOffers: scoredAll.filter((o) => o.is_sponsored),
  });

  if (demandItems.length === 0) {
    return {
      ok: true,
      currency: 'KES',
      as_of_iso: asOfIso,
      transport_mode: transportMode,
      total_requested: 0,
      rules_verification_status: config.verification_status,
      single_shop_options: [],
      split_options: [],
      recommended_options: [],
      justification: {
        verdict: 'SINGLE_SHOP_ONLY',
        headline: 'Add items to compare single-shop vs split baskets',
        explanation: 'No basket items were supplied yet.',
        best_single_shop: null,
        best_split_basket: null,
        gross_goods_savings_minor: 0,
        extra_transport_cost_minor: 0,
        stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
        net_savings_minor: 0,
        extra_distance_km: 0,
        coverage_gain: 0,
        worth_extra_trip: false,
      },
      sponsored_placements: sponsoredPlacements,
      organic_ranking_guarantee:
        'Organic basket ranking sorts strictly by availability, freshness-adjusted cost, and transport fare. Sponsored placements are isolated and labeled Sponsored.',
    };
  }

  // Group in-stock offers by store (business_id + shop_name)
  // Notice: organic ranking ignores is_sponsored completely, only checking stock, distance, price & freshness.
  const originCounty = (params.origin?.county || 'Nairobi').trim() || 'Nairobi';
  const originTown = (params.origin?.town || 'Nairobi CBD').trim() || 'Nairobi CBD';

  interface StoreBucket {
    store_key: string;
    business_id: string;
    shop_name: string;
    county: string;
    town: string;
    offers: ScoredMarketOffer[];
  }

  const byStore = new Map<string, StoreBucket>();
  for (const offer of scoredAll) {
    if (offer.availability_status === 'OUT_OF_STOCK') continue;
    if (offer.effective_price_minor <= 0) continue;
    const sCounty = (offer.county || originCounty).trim();
    const sTown = (offer.town || originTown).trim();
    if (typeof params.max_distance_km === 'number' && params.max_distance_km > 0 && params.origin?.county) {
      const dist = estimateDistanceBetweenLocationsKm(
        { county: originCounty, town: originTown },
        { county: sCounty, town: sTown }
      );
      if (dist !== null && dist > params.max_distance_km) continue;
    }

    const storeKey = `${offer.business_id}::${normalizeMatchKey(offer.shop_name)}`;
    const bucket = byStore.get(storeKey) || {
      store_key: storeKey,
      business_id: offer.business_id,
      shop_name: offer.shop_name,
      county: sCounty,
      town: sTown,
      offers: [],
    };
    bucket.offers.push(offer);
    byStore.set(storeKey, bucket);
  }

  // Build substitute lookup map for each canonical_id
  const subMap = new Map<string, Array<{ sub_id: string; relation_type: string; similarity_bps: number; reason: string }>>();
  for (const sub of params.substitutes || []) {
    if (!sub.active) continue;
    const from = (sub.effective_from || '').slice(0, 10);
    const to = sub.effective_to ? sub.effective_to.slice(0, 10) : null;
    if (from && from > asOfDate) continue;
    if (to && to < asOfDate) continue;
    const list = subMap.get(sub.canonical_id) || [];
    list.push({
      sub_id: sub.substitute_canonical_id,
      relation_type: sub.relation_type,
      similarity_bps: sub.similarity_bps,
      reason: sub.reason || 'Curated equivalent substitute',
    });
    subMap.set(sub.canonical_id, list);
    if (sub.bidirectional) {
      const rev = subMap.get(sub.substitute_canonical_id) || [];
      rev.push({
        sub_id: sub.canonical_id,
        relation_type: sub.relation_type,
        similarity_bps: sub.similarity_bps,
        reason: sub.reason || 'Curated equivalent substitute',
      });
      subMap.set(sub.substitute_canonical_id, rev);
    }
  }

  const matchedMaxLineMinor = demandItems.map(() => 0);
  const storeMatches = new Map<string, Array<BasketLineMatchV2 | null>>();

  for (const [storeKey, store] of byStore.entries()) {
    const rowLines: Array<BasketLineMatchV2 | null> = [];
    demandItems.forEach((d, idx) => {
      const qty = Math.max(1, Number(d.qty || 1));
      let bestDirect: { offer: ScoredMarketOffer; score: number } | null = null;
      for (const offer of store.offers) {
        const sc = scoreDirectMatchForDemand(d, offer);
        if (sc <= 0) continue;
        if (
          !bestDirect ||
          sc > bestDirect.score ||
          (sc === bestDirect.score &&
            offer.freshness.freshness_adjusted_price_minor <
              bestDirect.offer.freshness.freshness_adjusted_price_minor)
        ) {
          bestDirect = { offer, score: sc };
        }
      }

      let chosenOffer: ScoredMarketOffer | null = bestDirect?.offer || null;
      let isSub = false;
      let subReason: string | null = null;
      let subSimBps: number | null = null;

      // Try curated canonical substitute or soft equivalent inside this store if missing/OOS
      if (!chosenOffer && d.allow_substitutes !== false) {
        const curatedSubs = d.canonical_id ? subMap.get(d.canonical_id) || [] : [];
        let bestCurated: { offer: ScoredMarketOffer; sim: number; reason: string } | null = null;
        for (const s of curatedSubs) {
          for (const offer of store.offers) {
            if (offer.canonical_id !== s.sub_id) continue;
            if (
              !bestCurated ||
              s.similarity_bps > bestCurated.sim ||
              (s.similarity_bps === bestCurated.sim &&
                offer.freshness.freshness_adjusted_price_minor <
                  bestCurated.offer.freshness.freshness_adjusted_price_minor)
            ) {
              bestCurated = { offer, sim: s.similarity_bps, reason: s.reason };
            }
          }
        }
        if (bestCurated) {
          chosenOffer = bestCurated.offer;
          isSub = true;
          subReason = bestCurated.reason;
          subSimBps = bestCurated.sim;
        } else {
          // Token-level soft substitute (at least 1 key token overlap inside same store)
          const dTokens = tokenizeMatchWords(d.product);
          let bestSoft: { offer: ScoredMarketOffer; sim: number } | null = null;
          for (const offer of store.offers) {
            const oTokens = tokenizeMatchWords(`${offer.product_name} ${offer.brand || ''}`);
            const oSet = new Set(oTokens);
            const hits = dTokens.filter((t) => oSet.has(t)).length;
            if (hits === 0) continue;
            const sim = Math.round((hits / Math.max(dTokens.length, oTokens.length)) * 8500);
            if (sim < 3500) continue;
            if (
              !bestSoft ||
              sim > bestSoft.sim ||
              (sim === bestSoft.sim &&
                offer.freshness.freshness_adjusted_price_minor <
                  bestSoft.offer.freshness.freshness_adjusted_price_minor)
            ) {
              bestSoft = { offer, sim };
            }
          }
          if (bestSoft) {
            chosenOffer = bestSoft.offer;
            isSub = true;
            subReason = 'Alternative brand/pack in store';
            subSimBps = bestSoft.sim;
          }
        }
      }

      if (!chosenOffer) {
        rowLines.push(null);
        return;
      }

      const lineTotalMinor = Math.round(chosenOffer.effective_price_minor * qty);
      const adjLineMinor = Math.round(chosenOffer.freshness.freshness_adjusted_price_minor * qty);
      if (lineTotalMinor > matchedMaxLineMinor[idx]) {
        matchedMaxLineMinor[idx] = lineTotalMinor;
      }

      rowLines.push({
        demand_id: d.id,
        demand_product: d.product,
        qty,
        matched_listing_id: chosenOffer.id,
        matched_canonical_id: chosenOffer.canonical_id,
        matched_product: chosenOffer.product_name,
        shop_name: chosenOffer.shop_name,
        business_id: chosenOffer.business_id,
        county: store.county,
        town: store.town,
        listing_type: chosenOffer.listing_type,
        unit: chosenOffer.unit,
        unit_price_minor: chosenOffer.effective_price_minor,
        line_total_minor: lineTotalMinor,
        freshness_adjusted_line_total_minor: adjLineMinor,
        freshness: chosenOffer.freshness,
        availability_status: chosenOffer.availability_status,
        availability_label: chosenOffer.availability_label,
        last_updated_at: chosenOffer.last_updated_at,
        is_substitute: isSub,
        substitute_reason: subReason,
        substitute_similarity_bps: subSimBps,
        // Organic ranking is never influenced by sponsorship; keep sponsored label separate
        is_sponsored: false,
        sponsored_label: null,
      });
    });

    if (rowLines.some((l) => l !== null)) {
      storeMatches.set(storeKey, rowLines);
    }
  }

  const baselineLineMinor = demandItems.map((d, idx) => {
    const qty = Math.max(1, Number(d.qty || 1));
    if (d.baseline_unit_price_minor && d.baseline_unit_price_minor > 0) {
      return Math.round(d.baseline_unit_price_minor * qty);
    }
    return matchedMaxLineMinor[idx];
  });

  // 1) Evaluate all Single-Shop options
  const storesList = Array.from(byStore.values()).filter((s) => storeMatches.has(s.store_key));
  const singleOptions: BasketPlanOptionV2[] = [];

  for (const store of storesList) {
    const rowLines = storeMatches.get(store.store_key)!;
    const lines: BasketLineMatchV2[] = [];
    const missing: string[] = [];
    let goodsMinor = 0;
    let adjGoodsMinor = 0;
    let baselineForMatched = 0;
    let subCount = 0;
    let freshnessSum = 0;

    demandItems.forEach((d, idx) => {
      const line = rowLines[idx];
      if (line) {
        lines.push(line);
        goodsMinor += line.line_total_minor;
        adjGoodsMinor += line.freshness_adjusted_line_total_minor;
        baselineForMatched += baselineLineMinor[idx] || line.line_total_minor;
        if (line.is_substitute) subCount += 1;
        freshnessSum += line.freshness.score_bps;
      } else {
        missing.push(d.product);
      }
    });

    if (lines.length === 0) continue;

    const legOut = buildTransportLeg({
      fromLabel: 'Your Location',
      toLabel: store.shop_name,
      fromCounty: originCounty,
      fromTown: originTown,
      toCounty: store.county,
      toTown: store.town,
      mode: transportMode,
    });
    const legBack = buildTransportLeg({
      fromLabel: store.shop_name,
      toLabel: 'Your Location',
      fromCounty: store.county,
      fromTown: store.town,
      toCounty: originCounty,
      toTown: originTown,
      mode: transportMode,
    });
    const transportMinor = legOut.fare_minor + legBack.fare_minor;
    const baseSav = Math.max(0, baselineForMatched - goodsMinor);

    singleOptions.push({
      rank: 0,
      mode: 'single_store',
      primary_business_id: store.business_id,
      primary_shop_name: store.shop_name,
      primary_county: store.county,
      primary_town: store.town,
      matched_count: lines.length,
      substituted_count: subCount,
      total_requested: demandItems.length,
      coverage_pct: Math.round((lines.length / demandItems.length) * 100),
      missing_items: missing,
      goods_subtotal_minor: goodsMinor,
      freshness_adjusted_goods_minor: adjGoodsMinor,
      transport_fare_minor: transportMinor,
      total_with_transport_minor: goodsMinor + transportMinor,
      freshness_weighted_total_minor: adjGoodsMinor + transportMinor,
      avg_freshness_score_bps: Math.round(freshnessSum / lines.length),
      baseline_savings_minor: baseSav,
      net_savings_vs_baseline_minor: baseSav - transportMinor,
      transport_legs: [legOut, legBack],
      lines,
    });
  }

  singleOptions.sort((a, b) => {
    if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
    if (a.freshness_weighted_total_minor !== b.freshness_weighted_total_minor) {
      return a.freshness_weighted_total_minor - b.freshness_weighted_total_minor;
    }
    return b.avg_freshness_score_bps - a.avg_freshness_score_bps;
  });

  // 2) Evaluate Split-Basket pairs (bounded top 14 stores to remain lightweight on Cloudflare free tier)
  const topForPairs = [...storesList]
    .sort((a, b) => {
      const optA = singleOptions.find((o) => o.primary_shop_name === a.shop_name && o.primary_business_id === a.business_id);
      const optB = singleOptions.find((o) => o.primary_shop_name === b.shop_name && o.primary_business_id === b.business_id);
      return (optA?.freshness_weighted_total_minor ?? 1e12) - (optB?.freshness_weighted_total_minor ?? 1e12);
    })
    .slice(0, 14);

  const splitOptions: BasketPlanOptionV2[] = [];
  if (demandItems.length > 1 && topForPairs.length >= 2) {
    for (let i = 0; i < topForPairs.length; i += 1) {
      for (let j = i + 1; j < topForPairs.length; j += 1) {
        const sA = topForPairs[i];
        const sB = topForPairs[j];
        const mA = storeMatches.get(sA.store_key)!;
        const mB = storeMatches.get(sB.store_key)!;

        const lines: BasketLineMatchV2[] = [];
        const missing: string[] = [];
        let goodsMinor = 0;
        let adjGoodsMinor = 0;
        let baselineForMatched = 0;
        let subCount = 0;
        let freshnessSum = 0;
        let fromA = 0;
        let fromB = 0;

        demandItems.forEach((d, idx) => {
          const a = mA[idx];
          const b = mB[idx];
          let chosen: { line: BasketLineMatchV2; src: 'A' | 'B' } | null = null;
          if (a && b) {
            // Prefer exact non-substitute over substitute when choosing per line, then lower freshness-adjusted total
            if (a.is_substitute !== b.is_substitute) {
              chosen = a.is_substitute ? { line: b, src: 'B' } : { line: a, src: 'A' };
            } else {
              chosen =
                a.freshness_adjusted_line_total_minor <= b.freshness_adjusted_line_total_minor
                  ? { line: a, src: 'A' }
                  : { line: b, src: 'B' };
            }
          } else if (a) {
            chosen = { line: a, src: 'A' };
          } else if (b) {
            chosen = { line: b, src: 'B' };
          }

          if (chosen) {
            lines.push(chosen.line);
            goodsMinor += chosen.line.line_total_minor;
            adjGoodsMinor += chosen.line.freshness_adjusted_line_total_minor;
            baselineForMatched += baselineLineMinor[idx] || chosen.line.line_total_minor;
            if (chosen.line.is_substitute) subCount += 1;
            freshnessSum += chosen.line.freshness.score_bps;
            if (chosen.src === 'A') fromA += 1;
            else fromB += 1;
          } else {
            missing.push(d.product);
          }
        });

        if (fromA === 0 || fromB === 0 || lines.length === 0) continue;

        const primary = fromA >= fromB ? sA : sB;
        const secondary = fromA >= fromB ? sB : sA;

        // Route: Origin -> Primary -> Secondary -> Origin
        const leg1 = buildTransportLeg({
          fromLabel: 'Your Location',
          toLabel: primary.shop_name,
          fromCounty: originCounty,
          fromTown: originTown,
          toCounty: primary.county,
          toTown: primary.town,
          mode: transportMode,
        });
        const leg2 = buildTransportLeg({
          fromLabel: primary.shop_name,
          toLabel: secondary.shop_name,
          fromCounty: primary.county,
          fromTown: primary.town,
          toCounty: secondary.county,
          toTown: secondary.town,
          mode: transportMode,
        });
        const leg3 = buildTransportLeg({
          fromLabel: secondary.shop_name,
          toLabel: 'Your Location',
          fromCounty: secondary.county,
          fromTown: secondary.town,
          toCounty: originCounty,
          toTown: originTown,
          mode: transportMode,
        });

        const transportMinor = leg1.fare_minor + leg2.fare_minor + leg3.fare_minor;
        const baseSav = Math.max(0, baselineForMatched - goodsMinor);

        splitOptions.push({
          rank: 0,
          mode: 'two_store_split',
          primary_business_id: primary.business_id,
          primary_shop_name: primary.shop_name,
          primary_county: primary.county,
          primary_town: primary.town,
          secondary_business_id: secondary.business_id,
          secondary_shop_name: secondary.shop_name,
          secondary_county: secondary.county,
          secondary_town: secondary.town,
          matched_count: lines.length,
          substituted_count: subCount,
          total_requested: demandItems.length,
          coverage_pct: Math.round((lines.length / demandItems.length) * 100),
          missing_items: missing,
          goods_subtotal_minor: goodsMinor,
          freshness_adjusted_goods_minor: adjGoodsMinor,
          transport_fare_minor: transportMinor,
          total_with_transport_minor: goodsMinor + transportMinor,
          freshness_weighted_total_minor: adjGoodsMinor + transportMinor,
          avg_freshness_score_bps: Math.round(freshnessSum / lines.length),
          baseline_savings_minor: baseSav,
          net_savings_vs_baseline_minor: baseSav - transportMinor,
          transport_legs: [leg1, leg2, leg3],
          lines,
        });
      }
    }
  }

  splitOptions.sort((a, b) => {
    if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
    return a.freshness_weighted_total_minor - b.freshness_weighted_total_minor;
  });

  // 3) Single-Shop vs Split-Basket Justification Analysis
  const bestSingle = singleOptions[0] || null;
  const bestSplit = splitOptions[0] || null;
  const justification = buildTripJustification({
    bestSingle,
    bestSplit,
    config,
  });

  const combinedPool: BasketPlanOptionV2[] = [
    ...singleOptions.slice(0, 4),
    ...splitOptions.slice(0, 4),
  ];
  combinedPool.sort((a, b) => {
    if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
    if (a.freshness_weighted_total_minor !== b.freshness_weighted_total_minor) {
      return a.freshness_weighted_total_minor - b.freshness_weighted_total_minor;
    }
    return a.mode === 'single_store' ? -1 : 1;
  });

  const limit = Math.max(1, Math.min(10, params.limit || 6));
  const recommended = combinedPool.slice(0, limit).map((opt, idx) => ({
    ...opt,
    rank: idx + 1,
  }));

  return {
    ok: true,
    currency: 'KES',
    as_of_iso: asOfIso,
    transport_mode: transportMode,
    total_requested: demandItems.length,
    rules_verification_status: config.verification_status,
    single_shop_options: singleOptions.slice(0, 4).map((o, idx) => ({ ...o, rank: idx + 1 })),
    split_options: splitOptions.slice(0, 4).map((o, idx) => ({ ...o, rank: idx + 1 })),
    recommended_options: recommended,
    justification,
    sponsored_placements: sponsoredPlacements,
    organic_ranking_guarantee:
      'Organic basket ranking sorts strictly by availability, freshness-adjusted cost, and transport fare. Sponsored placements are isolated and labeled Sponsored.',
  };
}

function sumOptionDistanceKm(option: BasketPlanOptionV2 | null): number {
  if (!option) return 0;
  return option.transport_legs.reduce((s, leg) => s + Number(leg.distance_km || 0), 0);
}

export function buildTripJustification(params: {
  bestSingle: BasketPlanOptionV2 | null;
  bestSplit: BasketPlanOptionV2 | null;
  config: ResolvedPriceIntelligenceConfig;
}): TripJustificationAnalysis {
  const { bestSingle, bestSplit, config } = params;

  if (!bestSingle && !bestSplit) {
    return {
      verdict: 'SINGLE_SHOP_ONLY',
      headline: 'No matching in-stock shops found',
      explanation:
        'None of the available shops currently hold matching in-stock items for your basket. Try enabling substitutions or widening your search radius.',
      best_single_shop: null,
      best_split_basket: null,
      gross_goods_savings_minor: 0,
      extra_transport_cost_minor: 0,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: 0,
      extra_distance_km: 0,
      coverage_gain: 0,
      worth_extra_trip: false,
    };
  }

  if (bestSingle && !bestSplit) {
    return {
      verdict: 'SINGLE_SHOP_ONLY',
      headline: `One-stop basket at ${bestSingle.primary_shop_name} is best`,
      explanation: `No split combination improves on buying everything at ${bestSingle.primary_shop_name} (${formatMinorKes(bestSingle.goods_subtotal_minor)} goods + ${formatMinorKes(bestSingle.transport_fare_minor)} return fare).`,
      best_single_shop: bestSingle,
      best_split_basket: null,
      gross_goods_savings_minor: 0,
      extra_transport_cost_minor: 0,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: 0,
      extra_distance_km: 0,
      coverage_gain: 0,
      worth_extra_trip: false,
    };
  }

  if (!bestSingle && bestSplit) {
    return {
      verdict: 'SPLIT_RECOMMENDED',
      headline: `Split basket required across ${bestSplit.primary_shop_name} + ${bestSplit.secondary_shop_name}`,
      explanation: `No single shop stocks all items; splitting gives ${bestSplit.matched_count}/${bestSplit.total_requested} items for ${formatMinorKes(bestSplit.goods_subtotal_minor)} plus ${formatMinorKes(bestSplit.transport_fare_minor)} transport.`,
      best_single_shop: null,
      best_split_basket: bestSplit,
      gross_goods_savings_minor: 0,
      extra_transport_cost_minor: bestSplit.transport_fare_minor,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: 0,
      extra_distance_km: sumOptionDistanceKm(bestSplit),
      coverage_gain: bestSplit.matched_count,
      worth_extra_trip: true,
    };
  }

  // Both bestSingle and bestSplit exist
  const single = bestSingle!;
  const split = bestSplit!;
  const coverageGain = split.matched_count - single.matched_count;
  const extraTransportMinor = Math.max(
    0,
    split.transport_fare_minor - single.transport_fare_minor
  );
  const grossGoodsSavingsMinor = single.goods_subtotal_minor - split.goods_subtotal_minor;
  const netSavingsMinor =
    single.total_with_transport_minor - split.total_with_transport_minor;
  const freshnessAdjustedNetMinor =
    single.freshness_weighted_total_minor - split.freshness_weighted_total_minor;
  const extraKm = Math.max(0, sumOptionDistanceKm(split) - sumOptionDistanceKm(single));

  // Case A: Splitting completes items that the single best store doesn't have in stock
  if (coverageGain > 0) {
    return {
      verdict: 'SPLIT_RECOMMENDED',
      headline: `Extra stop adds ${coverageGain} missing item(s)`,
      explanation: `${single.primary_shop_name} is missing ${single.missing_items.length} item(s). Visiting ${split.primary_shop_name} + ${split.secondary_shop_name} covers ${split.matched_count}/${split.total_requested} items for ${formatMinorKes(extraTransportMinor)} extra transport fare.`,
      best_single_shop: single,
      best_split_basket: split,
      gross_goods_savings_minor: grossGoodsSavingsMinor,
      extra_transport_cost_minor: extraTransportMinor,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: netSavingsMinor,
      extra_distance_km: extraKm,
      coverage_gain: coverageGain,
      worth_extra_trip: true,
    };
  }

  // Case B: Same or worse coverage — compare money + freshness + stop convenience hurdle
  const effectiveNetAfterHurdle =
    freshnessAdjustedNetMinor - config.extra_stop_time_overhead_minor;

  if (
    netSavingsMinor >= config.min_split_net_savings_minor &&
    effectiveNetAfterHurdle > 0
  ) {
    return {
      verdict: 'SPLIT_RECOMMENDED',
      headline: `Splitting saves ${formatMinorKes(netSavingsMinor)} net after fare`,
      explanation: `Splitting across ${split.primary_shop_name} + ${split.secondary_shop_name} cuts item spend by ${formatMinorKes(grossGoodsSavingsMinor)} while adding ${formatMinorKes(extraTransportMinor)} in extra transport fare (~${extraKm.toFixed(1)} km), leaving ${formatMinorKes(netSavingsMinor)} net savings — worth the extra trip.`,
      best_single_shop: single,
      best_split_basket: split,
      gross_goods_savings_minor: grossGoodsSavingsMinor,
      extra_transport_cost_minor: extraTransportMinor,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: netSavingsMinor,
      extra_distance_km: extraKm,
      coverage_gain: 0,
      worth_extra_trip: true,
    };
  }

  if (grossGoodsSavingsMinor > 0 && netSavingsMinor <= 0) {
    const lossMinor = Math.abs(netSavingsMinor);
    return {
      verdict: 'SINGLE_SHOP_BETTER',
      headline: `Extra trip costs more than it saves (-${formatMinorKes(lossMinor)})`,
      explanation: `Splitting across ${split.primary_shop_name} + ${split.secondary_shop_name} saves ${formatMinorKes(grossGoodsSavingsMinor)} on shelf prices, but the extra trip adds ${formatMinorKes(extraTransportMinor)} in fare (net loss of ${formatMinorKes(lossMinor)}). Buy everything at ${single.primary_shop_name}.`,
      best_single_shop: single,
      best_split_basket: split,
      gross_goods_savings_minor: grossGoodsSavingsMinor,
      extra_transport_cost_minor: extraTransportMinor,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: netSavingsMinor,
      extra_distance_km: extraKm,
      coverage_gain: 0,
      worth_extra_trip: false,
    };
  }

  if (netSavingsMinor > 0) {
    return {
      verdict: 'MARGINAL_TIE',
      headline: `Marginal split gain (${formatMinorKes(netSavingsMinor)}) — single shop is simpler`,
      explanation: `Splitting saves ${formatMinorKes(grossGoodsSavingsMinor)} on goods minus ${formatMinorKes(extraTransportMinor)} extra fare = ${formatMinorKes(netSavingsMinor)} net, which is below the ${formatMinorKes(config.min_split_net_savings_minor)} threshold (or ${formatMinorKes(config.extra_stop_time_overhead_minor)} second-stop overhead). Single shop at ${single.primary_shop_name} is recommended for convenience.`,
      best_single_shop: single,
      best_split_basket: split,
      gross_goods_savings_minor: grossGoodsSavingsMinor,
      extra_transport_cost_minor: extraTransportMinor,
      stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
      net_savings_minor: netSavingsMinor,
      extra_distance_km: extraKm,
      coverage_gain: 0,
      worth_extra_trip: false,
    };
  }

  return {
    verdict: 'SINGLE_SHOP_BETTER',
    headline: `${single.primary_shop_name} wins on both basket cost & transport`,
    explanation: `Buying everything at ${single.primary_shop_name} totals ${formatMinorKes(single.total_with_transport_minor)} (${formatMinorKes(single.goods_subtotal_minor)} goods + ${formatMinorKes(single.transport_fare_minor)} return fare), beating or matching every multi-store split.`,
    best_single_shop: single,
    best_split_basket: split,
    gross_goods_savings_minor: grossGoodsSavingsMinor,
    extra_transport_cost_minor: extraTransportMinor,
    stop_convenience_overhead_minor: config.extra_stop_time_overhead_minor,
    net_savings_minor: netSavingsMinor,
    extra_distance_km: extraKm,
    coverage_gain: 0,
    worth_extra_trip: false,
  };
}

export function evaluatePriceAlerts(params: {
  alerts: readonly PriceAlertRecord[];
  offers: readonly ScoredMarketOffer[];
  config: ResolvedPriceIntelligenceConfig;
  now_iso?: string;
}): EvaluatedAlertTrigger[] {
  const nowIso = params.now_iso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const cooldownMs = params.config.alert_cooldown_minutes * 60_000;
  const triggers: EvaluatedAlertTrigger[] = [];

  const sortedOffersByCanon = new Map<string, ScoredMarketOffer[]>();
  for (const offer of sortOffersOrganically(params.offers, 'freshness_adjusted_price')) {
    // Do not fire alerts on EXPIRED or OUT_OF_STOCK offers
    if (offer.availability_status === 'OUT_OF_STOCK') continue;
    if (offer.freshness.tier === 'EXPIRED') continue;
    const list = sortedOffersByCanon.get(offer.canonical_id) || [];
    list.push(offer);
    sortedOffersByCanon.set(offer.canonical_id, list);
  }

  for (const alert of params.alerts || []) {
    if (alert.status !== 'ACTIVE') continue;
    if (alert.last_triggered_at) {
      const lastMs = Date.parse(alert.last_triggered_at);
      if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
        continue;
      }
    }

    const candidates = sortedOffersByCanon.get(alert.canonical_id) || [];
    const geoFiltered = candidates.filter((o) => {
      if (alert.county && o.county && o.county.toLowerCase() !== alert.county.toLowerCase()) {
        return false;
      }
      if (alert.town && o.town && o.town.toLowerCase() !== alert.town.toLowerCase()) {
        return false;
      }
      return true;
    });
    const best = geoFiltered[0] || null;
    if (!best) continue;

    let shouldTrigger = false;
    let msg = '';
    const prevMinor = alert.last_notified_price_minor ?? alert.baseline_price_minor ?? null;

    if (alert.alert_type === 'TARGET_PRICE') {
      const target = alert.target_price_minor ?? 0;
      if (target > 0 && best.effective_price_minor <= target) {
        if (alert.last_notified_price_minor == null || best.effective_price_minor < alert.last_notified_price_minor) {
          shouldTrigger = true;
          msg = `${alert.product_name_snapshot} hit ${formatMinorKes(best.effective_price_minor)} at ${best.shop_name} (target ${formatMinorKes(target)}).`;
        }
      }
    } else if (alert.alert_type === 'PRICE_DROP') {
      const baseline = alert.last_notified_price_minor ?? alert.baseline_price_minor ?? 0;
      const minDropBps = alert.min_drop_bps ?? params.config.alert_min_drop_bps;
      if (baseline > 0 && best.effective_price_minor < baseline) {
        const dropBps = Math.round(((baseline - best.effective_price_minor) / baseline) * 10000);
        if (dropBps >= minDropBps) {
          shouldTrigger = true;
          msg = `${alert.product_name_snapshot} dropped ${(dropBps / 100).toFixed(1)}% to ${formatMinorKes(best.effective_price_minor)} at ${best.shop_name} (was ${formatMinorKes(baseline)}).`;
        }
      }
    } else if (alert.alert_type === 'BACK_IN_STOCK') {
      shouldTrigger = true;
      msg = `${alert.product_name_snapshot} is back in stock at ${best.shop_name} for ${formatMinorKes(best.effective_price_minor)}.`;
    }

    if (!shouldTrigger) continue;

    // Day-bucket + price idempotency key ensures job retries never send duplicate alert deliveries
    const dateBucket = nowIso.slice(0, 13); // hourly bucket
    const idemKey = `alrt_${alert.id}_${best.id}_${best.effective_price_minor}_${dateBucket}`;
    triggers.push({
      alert,
      matching_offer: best,
      previous_price_minor: prevMinor,
      delivery_message: msg,
      idempotency_key: idemKey,
    });
  }

  return triggers;
}
