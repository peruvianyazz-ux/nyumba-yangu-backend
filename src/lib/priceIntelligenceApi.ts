import { ApiHttpError } from './api.ts';
import { v2Request } from './v2Fetch.ts';
import {
  buildSponsoredPlacementsFromInput,
  buildSubstitutionSuggestions,
  evaluatePriceAlerts,
  kesToMinor,
  normalizeMatchKey,
  optimizeBasketV2,
  resolveEffectivePriceIntelligenceConfig,
  scoreMarketOffer,
  sortOffersOrganically,
  summarizePriceHistory,
  vendorListingToRawOffer,
} from '../shared/priceIntelligence/engine.ts';
import type {
  BasketDemandItemV2,
  BasketOptimizeResponseV2,
  CanonicalSubstituteRecord,
  PriceAlertChannel,
  PriceAlertDeliveryRecord,
  PriceAlertRecord,
  PriceAlertStatus,
  PriceAlertType,
  PriceHistorySummary,
  PriceObservationRecord,
  ResolvedPriceIntelligenceConfig,
  ScoredMarketOffer,
  SponsoredPlacementItem,
  SubstituteSuggestion,
} from '../shared/priceIntelligence/types.ts';
import type {
  MarketPriceEntry,
  SponsoredAd,
  TransportMode,
  VendorListing,
} from '../shared/types.ts';

const LOCAL_ALERTS_KEY = 'maze_pi_alerts_v2';
const LOCAL_DELIVERIES_KEY = 'maze_pi_deliveries_v2';

function shouldFallbackToLocal(err: unknown): boolean {
  if (err instanceof ApiHttpError) {
    return err.status === 0 || err.status === 404 || err.status === 501 || err.status === 502 || err.status === 503;
  }
  return false;
}

function readLocalJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key: string, val: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

export interface PriceHistoryApiResponse {
  ok: true;
  canonical_id: string;
  product_name: string;
  as_of_iso: string;
  config: ResolvedPriceIntelligenceConfig;
  history: PriceHistorySummary;
  offers: ScoredMarketOffer[];
  substitutes: SubstituteSuggestion[];
  sponsored_placements: SponsoredPlacementItem[];
  organic_ranking_guarantee: string;
}

export async function fetchPriceHistoryAndOffers(params: {
  canonical_id?: string | null;
  q?: string | null;
  county?: string | null;
  sort?: 'freshness_adjusted_price' | 'raw_price' | 'freshest';
  fallbackContext?: {
    vendorListings?: readonly VendorListing[];
    marketPrices?: readonly MarketPriceEntry[];
    ads?: readonly SponsoredAd[];
  };
}): Promise<PriceHistoryApiResponse> {
  const qs = new URLSearchParams();
  if (params.canonical_id) qs.set('canonical_id', params.canonical_id);
  if (params.q) qs.set('q', params.q);
  if (params.county && params.county !== 'All') qs.set('county', params.county);
  if (params.sort) qs.set('sort', params.sort);

  try {
    return await v2Request<PriceHistoryApiResponse>({
      method: 'GET',
      path: `/api/v2/price-intelligence/history?${qs.toString()}`,
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
  }

  const nowIso = new Date().toISOString();
  const config = resolveEffectivePriceIntelligenceConfig([], { as_of_date: nowIso.slice(0, 10) });
  const targetName = (params.q || params.canonical_id || '').trim();
  const targetKey = normalizeMatchKey(targetName);
  const canonId = params.canonical_id || targetKey || 'product';

  const allListings = params.fallbackContext?.vendorListings || [];
  const allRaw = allListings.map(vendorListingToRawOffer);
  const allScored = allRaw.map((r) => scoreMarketOffer(r, config, nowIso));

  const matchingOffers = allScored.filter((o) => {
    if (params.canonical_id && o.canonical_id === params.canonical_id) return true;
    if (!targetKey) return false;
    const ok = normalizeMatchKey(`${o.product_name} ${o.brand || ''}`);
    return ok.includes(targetKey) || targetKey.includes(normalizeMatchKey(o.product_name));
  });
  const sortedOffers = sortOffersOrganically(
    matchingOffers,
    params.sort || 'freshness_adjusted_price'
  );

  const observations: PriceObservationRecord[] = [];
  for (const mp of params.fallbackContext?.marketPrices || []) {
    const mpKey = normalizeMatchKey(`${mp.product} ${mp.brand || ''}`);
    if (!targetKey || (!mpKey.includes(targetKey) && !targetKey.includes(normalizeMatchKey(mp.product)))) {
      continue;
    }
    const priceMinor = kesToMinor(Number(mp.price || 0));
    observations.push({
      id: `mp_${mp.id}`,
      canonical_id: canonId,
      business_id: mp.owner_uid || 'crowd',
      branch_id: 'main',
      listing_id: null,
      listing_type: 'crowd_verified',
      shop_name: mp.store,
      county: (mp as { county?: string | null }).county || null,
      town: null,
      currency: 'KES',
      price_minor: priceMinor,
      promo_price_minor: null,
      effective_price_minor: priceMinor,
      availability_status: 'IN_STOCK',
      reported_available_qty: null,
      is_sponsored: false,
      source_kind: 'CROWD_VERIFIED',
      observed_at: mp.date ? `${mp.date.slice(0, 10)}T12:00:00.000Z` : nowIso,
    });
  }
  for (const off of sortedOffers) {
    observations.push({
      id: `lst_${off.id}`,
      canonical_id: canonId,
      business_id: off.business_id,
      branch_id: off.branch_id,
      listing_id: off.id,
      listing_type: off.listing_type,
      shop_name: off.shop_name,
      county: off.county,
      town: off.town,
      currency: 'KES',
      price_minor: off.price_minor,
      promo_price_minor: off.promo_price_minor,
      effective_price_minor: off.effective_price_minor,
      availability_status: off.availability_status,
      reported_available_qty: off.reported_available_qty,
      is_sponsored: off.is_sponsored,
      source_kind: 'LISTING_UPDATE',
      observed_at: off.last_updated_at || nowIso,
    });
  }

  const history = summarizePriceHistory(canonId, observations);
  const bestAvailable = sortedOffers.find((o) => o.availability_status !== 'OUT_OF_STOCK');
  const substitutes = buildSubstitutionSuggestions({
    canonical_id: canonId,
    target_name: targetName || sortedOffers[0]?.product_name || canonId,
    target_category: sortedOffers[0]?.category || null,
    target_unit: sortedOffers[0]?.unit || null,
    reference_price_minor: bestAvailable?.effective_price_minor ?? null,
    db_substitutes: [] as CanonicalSubstituteRecord[],
    candidate_offers: allScored,
    as_of_date: nowIso.slice(0, 10),
    limit: 5,
  });

  const sponsoredPlacements = buildSponsoredPlacementsFromInput({
    ads: params.fallbackContext?.ads,
    sponsoredOffers: sortedOffers.filter((o) => o.is_sponsored),
  });

  return {
    ok: true,
    canonical_id: canonId,
    product_name: sortedOffers[0]?.product_name || targetName || canonId,
    as_of_iso: nowIso,
    config,
    history,
    offers: sortedOffers,
    substitutes,
    sponsored_placements: sponsoredPlacements,
    organic_ranking_guarantee:
      'Offers are ranked strictly by availability, freshness-adjusted price, and verification timestamp. Sponsored placements never alter organic ordering.',
  };
}

export async function runBasketOptimizeV2(params: {
  token?: string | null;
  items: BasketDemandItemV2[];
  origin?: { county?: string | null; town?: string | null } | null;
  transport_mode?: TransportMode;
  max_distance_km?: number;
  fallbackContext?: {
    vendorListings: readonly VendorListing[];
    ads?: readonly SponsoredAd[];
  };
}): Promise<BasketOptimizeResponseV2> {
  try {
    return await v2Request<BasketOptimizeResponseV2>({
      method: 'POST',
      path: '/api/v2/price-intelligence/basket-optimize',
      token: params.token,
      idempotencyPrefix: 'bopt2',
      body: {
        items: params.items,
        origin: params.origin,
        transport_mode: params.transport_mode || 'matatu',
        max_distance_km: params.max_distance_km,
      },
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err) || !params.fallbackContext) throw err;
    const rawOffers = params.fallbackContext.vendorListings.map(vendorListingToRawOffer);
    return optimizeBasketV2({
      demand_items: params.items,
      offers: rawOffers,
      ads: params.fallbackContext.ads,
      origin: params.origin,
      transport_mode: params.transport_mode || 'matatu',
      max_distance_km: params.max_distance_km,
      limit: 6,
    });
  }
}

export interface PriceAlertsListResponse {
  ok: true;
  alerts: PriceAlertRecord[];
  deliveries: PriceAlertDeliveryRecord[];
  unread_count: number;
}

export async function fetchPriceAlerts(token?: string | null): Promise<PriceAlertsListResponse> {
  try {
    return await v2Request<PriceAlertsListResponse>({
      method: 'GET',
      path: '/api/v2/price-intelligence/alerts',
      token,
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const alerts = readLocalJson<PriceAlertRecord[]>(LOCAL_ALERTS_KEY, []).filter(
      (a) => a.status !== 'ARCHIVED'
    );
    const deliveries = readLocalJson<PriceAlertDeliveryRecord[]>(LOCAL_DELIVERIES_KEY, []);
    return {
      ok: true,
      alerts,
      deliveries,
      unread_count: deliveries.filter((d) => !d.read_at).length,
    };
  }
}

export async function createPriceAlert(
  token: string | null | undefined,
  payload: {
    canonical_id: string;
    product_name_snapshot: string;
    alert_type: PriceAlertType;
    target_price_minor?: number | null;
    min_drop_bps?: number | null;
    baseline_price_minor?: number | null;
    county?: string | null;
    town?: string | null;
    channel?: PriceAlertChannel;
    recipient_contact?: string | null;
  }
): Promise<{ ok: true; alert: PriceAlertRecord }> {
  try {
    return await v2Request<{ ok: true; alert: PriceAlertRecord }>({
      method: 'POST',
      path: '/api/v2/price-intelligence/alerts',
      token,
      idempotencyPrefix: 'palrt',
      body: payload,
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const record: PriceAlertRecord = {
      id: `palrt_loc_${Date.now().toString(36)}`,
      business_id: '__consumer__',
      branch_id: 'main',
      owner_uid: 'local_user',
      canonical_id: payload.canonical_id,
      product_name_snapshot: payload.product_name_snapshot,
      alert_type: payload.alert_type,
      target_price_minor: payload.target_price_minor ?? null,
      min_drop_bps: payload.min_drop_bps ?? null,
      county: payload.county ?? null,
      town: payload.town ?? null,
      channel: payload.channel || 'in_app',
      recipient_contact: payload.recipient_contact ?? null,
      status: 'ACTIVE',
      baseline_price_minor: payload.baseline_price_minor ?? null,
      last_notified_price_minor: null,
      last_triggered_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const prev = readLocalJson<PriceAlertRecord[]>(LOCAL_ALERTS_KEY, []);
    writeLocalJson(LOCAL_ALERTS_KEY, [record, ...prev]);
    return { ok: true, alert: record };
  }
}

export async function updatePriceAlertStatus(
  token: string | null | undefined,
  alertId: string,
  status: PriceAlertStatus
): Promise<{ ok: true; alert: PriceAlertRecord }> {
  try {
    return await v2Request<{ ok: true; alert: PriceAlertRecord }>({
      method: 'PATCH',
      path: `/api/v2/price-intelligence/alerts/${encodeURIComponent(alertId)}`,
      token,
      idempotencyPrefix: 'palrt_st',
      body: { status },
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const prev = readLocalJson<PriceAlertRecord[]>(LOCAL_ALERTS_KEY, []);
    const nowIso = new Date().toISOString();
    let updated: PriceAlertRecord | null = null;
    const next = prev.map((a) => {
      if (a.id !== alertId) return a;
      updated = { ...a, status, updated_at: nowIso };
      return updated;
    });
    writeLocalJson(LOCAL_ALERTS_KEY, next);
    if (!updated) throw new Error('Alert not found');
    return { ok: true, alert: updated };
  }
}

export async function markAlertDeliveryRead(
  token: string | null | undefined,
  deliveryId: string
): Promise<void> {
  try {
    await v2Request({
      method: 'POST',
      path: `/api/v2/price-intelligence/alerts/deliveries/${encodeURIComponent(deliveryId)}/read`,
      token,
      idempotencyPrefix: 'aldel_read',
      body: {},
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const prev = readLocalJson<PriceAlertDeliveryRecord[]>(LOCAL_DELIVERIES_KEY, []);
    writeLocalJson(
      LOCAL_DELIVERIES_KEY,
      prev.map((d) => (d.id === deliveryId ? { ...d, read_at: d.read_at || nowIso } : d))
    );
  }
}

export async function evaluatePriceAlertsNow(
  token: string | null | undefined,
  opts?: { canonical_id?: string | null; vendorListings?: readonly VendorListing[] }
): Promise<{ ok: true; evaluated_alerts: number; triggered_count: number }> {
  try {
    return await v2Request<{ ok: true; evaluated_alerts: number; triggered_count: number }>({
      method: 'POST',
      path: '/api/v2/price-intelligence/alerts/evaluate',
      token,
      idempotencyPrefix: 'palrt_eval',
      body: { canonical_id: opts?.canonical_id || null },
    });
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const alerts = readLocalJson<PriceAlertRecord[]>(LOCAL_ALERTS_KEY, []);
    const deliveries = readLocalJson<PriceAlertDeliveryRecord[]>(LOCAL_DELIVERIES_KEY, []);
    const config = resolveEffectivePriceIntelligenceConfig([], {
      as_of_date: nowIso.slice(0, 10),
    });
    const offers = (opts?.vendorListings || []).map((v) =>
      scoreMarketOffer(vendorListingToRawOffer(v), config, nowIso)
    );
    const triggers = evaluatePriceAlerts({ alerts, offers, config, now_iso: nowIso });
    const existingKeys = new Set(deliveries.map((d) => `${d.alert_id}:${d.idempotency_key}`));
    const added: PriceAlertDeliveryRecord[] = [];
    for (const t of triggers) {
      if (existingKeys.has(`${t.alert.id}:${t.idempotency_key}`)) continue;
      added.push({
        id: `aldel_loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        alert_id: t.alert.id,
        business_id: '__consumer__',
        branch_id: 'main',
        owner_uid: t.alert.owner_uid,
        canonical_id: t.alert.canonical_id,
        listing_id: t.matching_offer.id,
        shop_name: t.matching_offer.shop_name,
        county: t.matching_offer.county,
        town: t.matching_offer.town,
        triggered_price_minor: t.matching_offer.effective_price_minor,
        previous_price_minor: t.previous_price_minor,
        freshness_score_bps: t.matching_offer.freshness.score_bps,
        freshness_tier: t.matching_offer.freshness.tier,
        job_id: null,
        channel: t.alert.channel,
        delivery_status: 'DELIVERED',
        message: t.delivery_message,
        read_at: null,
        idempotency_key: t.idempotency_key,
        created_at: nowIso,
      });
    }
    if (added.length > 0) {
      writeLocalJson(LOCAL_DELIVERIES_KEY, [...added, ...deliveries]);
      const triggeredIds = new Map(added.map((a) => [a.alert_id, a.triggered_price_minor]));
      writeLocalJson(
        LOCAL_ALERTS_KEY,
        alerts.map((a) =>
          triggeredIds.has(a.id)
            ? {
                ...a,
                last_notified_price_minor: triggeredIds.get(a.id) ?? a.last_notified_price_minor,
                last_triggered_at: nowIso,
                updated_at: nowIso,
              }
            : a
        )
      );
    }
    return { ok: true, evaluated_alerts: alerts.length, triggered_count: added.length };
  }
}
