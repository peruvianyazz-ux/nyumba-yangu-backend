import type {
  AdAnalyticsSummary,
  AdCampaignRecord,
  AdCampaignStatus,
  AdCampaignType,
  AdConversionRecord,
  AdConversionSource,
  AdPaidEventPromoRecord,
  AdPlacementSlot,
  AdPricingModel,
  AdPricingRuleKey,
  AdPricingRuleRecord,
  AdWalletRecord,
  AdWalletTransactionRecord,
  ResolvedAdConfig,
  SponsoredSlotItem,
} from '../shared/adMarketplace/types.ts';
import { v2Request, type StaffActorHeadersInput } from './v2Fetch.ts';

export interface AdStaffContext {
  token?: string | null;
  staffHeaders?: StaffActorHeadersInput;
}

const CLICK_TOKEN_STORAGE_KEY = 'maze_ad_click_tokens_v1';

export function storeAdClickToken(campaignId: string, clickToken: string): void {
  if (typeof window === 'undefined' || !clickToken) return;
  try {
    const raw = window.sessionStorage.getItem(CLICK_TOKEN_STORAGE_KEY);
    const map: Record<string, { token: string; ts: number }> = raw ? JSON.parse(raw) : {};
    map[campaignId] = { token: clickToken, ts: Date.now() };
    window.sessionStorage.setItem(CLICK_TOKEN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage unavailability
  }
}

export function getStoredAdClickToken(campaignId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CLICK_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, { token: string; ts: number }>;
    return map[campaignId]?.token || null;
  } catch {
    return null;
  }
}

export function getOrCreateViewerId(): string {
  if (typeof window === 'undefined') return 'ssr_viewer';
  try {
    const key = 'maze_ad_viewer_id_v1';
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `vw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return `vw_${Date.now().toString(36)}`;
  }
}

export async function getAdRules(
  ctx: AdStaffContext,
  params?: { branch_id?: string; as_of_date?: string }
): Promise<{
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  config: ResolvedAdConfig;
  rules: AdPricingRuleRecord[];
}> {
  const qs = new URLSearchParams();
  if (params?.branch_id) qs.set('branch_id', params.branch_id);
  if (params?.as_of_date) qs.set('as_of_date', params.as_of_date);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request({
    method: 'GET',
    path: `/api/v2/ads/rules${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function upsertAdRule(
  ctx: AdStaffContext,
  input: {
    branch_id?: string;
    rule_key: AdPricingRuleKey;
    value_int: number;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    notes?: string;
  }
): Promise<{ ok: boolean; rule: AdPricingRuleRecord }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/rules',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adrul',
    body: input,
  });
}

export async function getAdWallet(
  ctx: AdStaffContext,
  params?: { branch_id?: string }
): Promise<{
  ok: boolean;
  business_id: string;
  branch_id: string;
  wallet: AdWalletRecord;
  transactions: AdWalletTransactionRecord[];
}> {
  const qs = params?.branch_id ? `?branch_id=${encodeURIComponent(params.branch_id)}` : '';
  return v2Request({
    method: 'GET',
    path: `/api/v2/ads/wallet${qs}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function topupAdWallet(
  ctx: AdStaffContext,
  input: {
    branch_id?: string;
    phone: string;
    amount_minor: number;
    channel?: 'mpesa' | 'bank';
    mpesa_receipt?: string;
  }
): Promise<{
  ok: boolean;
  wallet: AdWalletRecord;
  transaction: AdWalletTransactionRecord;
  stk_initiated: boolean;
  customer_message: string;
  journal_id?: string | null;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/wallet/topup',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adtop',
    body: input,
  });
}

export async function confirmAdWalletTopup(
  ctx: AdStaffContext,
  txId: string,
  input?: { branch_id?: string; mpesa_receipt?: string; result_code?: number; result_desc?: string }
): Promise<{
  ok: boolean;
  wallet: AdWalletRecord;
  transaction: AdWalletTransactionRecord;
  settled_now: boolean;
}> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/ads/wallet/topup/${encodeURIComponent(txId)}/confirm`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adtopcf',
    body: input || {},
  });
}

export async function refundAdWallet(
  ctx: AdStaffContext,
  input: {
    branch_id?: string;
    amount_minor: number;
    channel?: 'mpesa' | 'bank';
    reason?: string;
    reference?: string;
  }
): Promise<{
  ok: boolean;
  wallet: AdWalletRecord;
  transaction: AdWalletTransactionRecord;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/wallet/refund',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adref',
    body: input,
  });
}

export async function listAdCampaigns(
  ctx: AdStaffContext,
  params?: { branch_id?: string; status?: AdCampaignStatus; campaign_type?: AdCampaignType }
): Promise<{
  ok: boolean;
  business_id: string;
  campaigns: AdCampaignRecord[];
}> {
  const qs = new URLSearchParams();
  if (params?.branch_id) qs.set('branch_id', params.branch_id);
  if (params?.status) qs.set('status', params.status);
  if (params?.campaign_type) qs.set('campaign_type', params.campaign_type);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request({
    method: 'GET',
    path: `/api/v2/ads/campaigns${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export interface CreateAdCampaignInput {
  branch_id?: string;
  name: string;
  campaign_type: AdCampaignType;
  placement_slot?: AdPlacementSlot;
  pricing_model: AdPricingModel;
  bid_minor: number;
  daily_budget_minor?: number;
  total_budget_minor: number;
  scheduled_start_at?: string;
  scheduled_end_at?: string | null;
  status?: AdCampaignStatus;
  target_county?: string | null;
  target_town?: string | null;
  radius_km?: number | null;
  target_lat?: number | null;
  target_lng?: number | null;
  target_vertical?: string | null;
  target_sku_id?: string | null;
  target_service_id?: string | null;
  target_event_id?: string | null;
  store_slug?: string | null;
  shop_name?: string | null;
  promo_code?: string | null;
  discount_pct?: number;
  original_price_minor?: number | null;
  promo_price_minor?: number | null;
  promo_badge?: string | null;
  creative_title: string;
  creative_description?: string | null;
  creative_image_url?: string | null;
  creative_media_type?: 'image' | 'video';
  creative_video_url?: string | null;
  cta_label?: string | null;
  cta_url?: string | null;
  priority_score?: number;
}

export async function createAdCampaign(
  ctx: AdStaffContext,
  input: CreateAdCampaignInput
): Promise<{ ok: boolean; campaign: AdCampaignRecord }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/campaigns',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adcmp',
    body: input,
  });
}

export async function updateAdCampaign(
  ctx: AdStaffContext,
  campaignId: string,
  patch: Partial<CreateAdCampaignInput>
): Promise<{ ok: boolean; campaign: AdCampaignRecord }> {
  return v2Request({
    method: 'PATCH',
    path: `/api/v2/ads/campaigns/${encodeURIComponent(campaignId)}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adup',
    body: patch,
  });
}

export async function updateAdCampaignStatus(
  ctx: AdStaffContext,
  campaignId: string,
  status: AdCampaignStatus
): Promise<{ ok: boolean; campaign: AdCampaignRecord }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/ads/campaigns/${encodeURIComponent(campaignId)}/status`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adst',
    body: { status },
  });
}

export async function getAdAnalytics(
  ctx: AdStaffContext,
  params?: { branch_id?: string; days?: number }
): Promise<{
  ok: boolean;
  business_id: string;
  days: number;
  summary: AdAnalyticsSummary;
}> {
  const qs = new URLSearchParams();
  if (params?.branch_id) qs.set('branch_id', params.branch_id);
  if (params?.days) qs.set('days', String(params.days));
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request({
    method: 'GET',
    path: `/api/v2/ads/analytics${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function recordAdConversion(
  ctx: AdStaffContext,
  input: {
    branch_id?: string;
    campaign_id?: string;
    click_token?: string;
    promo_code?: string;
    conversion_source: AdConversionSource;
    external_order_id: string;
    order_total_minor: number;
  }
): Promise<{ ok: boolean; conversion: AdConversionRecord; deduplicated: boolean }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/conversions',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'adcnv',
    body: input,
  });
}

export async function listEventPromos(
  ctx: AdStaffContext
): Promise<{ ok: boolean; business_id: string; promos: AdPaidEventPromoRecord[] }> {
  return v2Request({
    method: 'GET',
    path: '/api/v2/ads/event-promos',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function createEventPromo(
  ctx: AdStaffContext,
  input: {
    branch_id?: string;
    event_id?: string;
    event_title: string;
    county: string;
    event_date: string;
    venue?: string;
    description?: string;
    shop_name?: string;
    payment_method: 'WALLET' | 'MPESA_STK';
    phone?: string;
    mpesa_receipt?: string;
  }
): Promise<{
  ok: boolean;
  promo: AdPaidEventPromoRecord;
  campaign: AdCampaignRecord;
  wallet: AdWalletRecord;
  stk_initiated: boolean;
  customer_message: string;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/event-promos',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'evprm',
    body: input,
  });
}

export async function confirmEventPromo(
  ctx: AdStaffContext,
  promoId: string,
  input?: { mpesa_receipt?: string; result_code?: number }
): Promise<{ ok: boolean; promo: AdPaidEventPromoRecord; activated_now: boolean }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/ads/event-promos/${encodeURIComponent(promoId)}/confirm`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'evcfm',
    body: input || {},
  });
}

export interface PlacementsResponse {
  ok: boolean;
  strictly_separated_from_organic: boolean;
  slots: SponsoredSlotItem[];
  hero_banners: SponsoredSlotItem[];
  featured_stores: SponsoredSlotItem[];
  sponsored_products: SponsoredSlotItem[];
  featured_events: SponsoredSlotItem[];
  geo_spotlights: SponsoredSlotItem[];
}

export async function fetchSponsoredPlacements(params?: {
  slot?: AdPlacementSlot | 'all';
  county?: string | null;
  town?: string | null;
  vertical?: string | null;
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  limit?: number;
}): Promise<PlacementsResponse> {
  const qs = new URLSearchParams();
  if (params?.slot) qs.set('slot', params.slot);
  if (params?.county && params.county !== 'All') qs.set('county', params.county);
  if (params?.town) qs.set('town', params.town);
  if (params?.vertical && params.vertical !== 'All') qs.set('vertical', params.vertical);
  if (params?.query) qs.set('q', params.query);
  if (typeof params?.lat === 'number' && Number.isFinite(params.lat)) {
    qs.set('lat', String(params.lat));
  }
  if (typeof params?.lng === 'number' && Number.isFinite(params.lng)) {
    qs.set('lng', String(params.lng));
  }
  if (params?.limit) qs.set('limit', String(params.limit));
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request<PlacementsResponse>({
    method: 'GET',
    path: `/api/v2/ads/placements${query}`,
    timeoutMs: 8000,
  });
}

export async function logAdImpression(input: {
  campaign_id: string;
  surface: string;
  placement_slot?: string;
  viewer_id?: string;
}): Promise<{ ok: boolean; is_bot: boolean; billed_minor: number }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/ads/events/impression',
    timeoutMs: 6000,
    body: {
      ...input,
      viewer_id: input.viewer_id || getOrCreateViewerId(),
    },
  });
}

export async function logAdClick(input: {
  campaign_id: string;
  surface: string;
  placement_slot?: string;
  viewer_id?: string;
}): Promise<{
  ok: boolean;
  is_bot: boolean;
  billed_minor: number;
  click_token: string | null;
}> {
  const res = await v2Request<{
    ok: boolean;
    is_bot: boolean;
    billed_minor: number;
    click_token: string | null;
  }>({
    method: 'POST',
    path: '/api/v2/ads/events/click',
    timeoutMs: 6000,
    body: {
      ...input,
      viewer_id: input.viewer_id || getOrCreateViewerId(),
    },
  });
  if (res.click_token) {
    storeAdClickToken(input.campaign_id, res.click_token);
  }
  return res;
}
