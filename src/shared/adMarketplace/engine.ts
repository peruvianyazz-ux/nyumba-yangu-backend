import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { CoaAccountPostable, PostingJournalInput } from '../accounting/posting.ts';
import {
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  AdAnalyticsSummary,
  AdBotEvaluationResult,
  AdCampaignRecord,
  AdCampaignType,
  AdDailyMetricRecord,
  AdDedupBucketRecord,
  AdPlacementSlot,
  AdPricingRuleKey,
  AdPricingRuleRecord,
  AdTelemetryEventType,
  CampaignAnalyticsRow,
  ResolvedAdConfig,
  SponsoredSlotItem,
} from './types.ts';

export const AD_WALLET_PREPAID_ACCOUNT_CODE = '1365';
export const AD_MARKETING_EXPENSE_ACCOUNT_CODE = '5268';
export const AD_VAT_INPUT_ACCOUNT_CODE = '1350';
export const AD_MPESA_ACCOUNT_CODE = '1020';
export const AD_BANK_ACCOUNT_CODE = '1030';
export const AD_CASH_ACCOUNT_CODE = '1010';

export type AdCoaAccountLike = Pick<
  CoaAccountPostable,
  'account_code' | 'active' | 'is_postable' | 'system_role'
>;

export function resolveAdPaymentAccountCode(
  channel: 'mpesa' | 'bank' | 'cash',
  coa?: readonly AdCoaAccountLike[]
): string {
  const defaultCode =
    channel === 'cash' ? AD_CASH_ACCOUNT_CODE : channel === 'bank' ? AD_BANK_ACCOUNT_CODE : AD_MPESA_ACCOUNT_CODE;
  if (!coa || coa.length === 0) return defaultCode;
  const isPostable = (a: AdCoaAccountLike) =>
    Boolean(a.active) && a.is_postable !== false && a.is_postable !== 0;
  const byRole = coa.find((a) => isPostable(a) && a.system_role === channel);
  if (byRole) return byRole.account_code;
  const exact = coa.find((a) => isPostable(a) && a.account_code === defaultCode);
  return exact ? exact.account_code : defaultCode;
}

function isEffectiveDateWindow(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  if (effectiveFrom && effectiveFrom > asOfDate) return false;
  if (effectiveTo && effectiveTo < asOfDate) return false;
  return true;
}

export function resolveEffectiveAdRule(
  rules: readonly AdPricingRuleRecord[],
  ruleKey: AdPricingRuleKey,
  opts?: { business_id?: string; branch_id?: string; as_of_date?: string }
): AdPricingRuleRecord | null {
  const bizId = opts?.business_id || '*';
  const branchId = opts?.branch_id || '*';
  const asOf = (opts?.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const candidates = rules
    .filter(
      (r) =>
        Number(r.active ?? 1) === 1 &&
        r.rule_key === ruleKey &&
        (r.business_id === bizId || r.business_id === '*') &&
        (r.branch_id === branchId || r.branch_id === '*') &&
        isEffectiveDateWindow(r.effective_from, r.effective_to, asOf)
    )
    .sort((a, b) => {
      const aScore = (a.business_id === bizId ? 2 : 0) + (a.branch_id === branchId ? 1 : 0);
      const bScore = (b.business_id === bizId ? 2 : 0) + (b.branch_id === branchId ? 1 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return b.effective_from.localeCompare(a.effective_from);
    });

  return candidates[0] || null;
}

export function resolveEffectiveAdConfig(
  rules: readonly AdPricingRuleRecord[],
  opts?: { business_id?: string; branch_id?: string; as_of_date?: string }
): ResolvedAdConfig {
  const minCpc = resolveEffectiveAdRule(rules, 'MIN_CPC_MINOR', opts);
  const minCpm = resolveEffectiveAdRule(rules, 'MIN_CPM_MINOR', opts);
  const minCpa = resolveEffectiveAdRule(rules, 'MIN_CPA_MINOR', opts);
  const minTopup = resolveEffectiveAdRule(rules, 'MIN_WALLET_TOPUP_MINOR', opts);
  const evtFee = resolveEffectiveAdRule(rules, 'EVENT_BOOST_FEE_MINOR', opts);
  const evtDays = resolveEffectiveAdRule(rules, 'EVENT_BOOST_DURATION_DAYS', opts);
  const taxFlag = resolveEffectiveAdRule(rules, 'AD_TAX_APPLICABLE_FLAG', opts);
  const impCd = resolveEffectiveAdRule(rules, 'BOT_IMPRESSION_COOLDOWN_SEC', opts);
  const clkCd = resolveEffectiveAdRule(rules, 'BOT_CLICK_COOLDOWN_SEC', opts);
  const burstCap = resolveEffectiveAdRule(rules, 'BOT_HOURLY_VIEWER_BURST_CAP', opts);
  const attrDays = resolveEffectiveAdRule(rules, 'ATTRIBUTION_WINDOW_DAYS', opts);

  const matched = [
    minCpc,
    minCpm,
    minCpa,
    minTopup,
    evtFee,
    evtDays,
    taxFlag,
    impCd,
    clkCd,
    burstCap,
    attrDays,
  ].filter((r): r is AdPricingRuleRecord => Boolean(r));

  const anyNeedsVerification =
    matched.length === 0 || matched.some((r) => r.verification_status === 'NEEDS_VERIFICATION');

  return {
    min_cpc_minor: minCpc ? Math.max(0, minCpc.value_int) : 500,
    min_cpm_minor: minCpm ? Math.max(0, minCpm.value_int) : 10000,
    min_cpa_minor: minCpa ? Math.max(0, minCpa.value_int) : 2500,
    min_wallet_topup_minor: minTopup ? Math.max(100, minTopup.value_int) : 10000,
    event_boost_fee_minor: evtFee ? Math.max(0, evtFee.value_int) : 10000,
    event_boost_duration_days: evtDays ? Math.max(1, evtDays.value_int) : 7,
    tax_applicable: taxFlag ? taxFlag.value_int === 1 : false,
    bot_impression_cooldown_sec: impCd ? Math.max(1, impCd.value_int) : 60,
    bot_click_cooldown_sec: clkCd ? Math.max(1, clkCd.value_int) : 300,
    bot_hourly_viewer_burst_cap: burstCap ? Math.max(1, burstCap.value_int) : 20,
    attribution_window_days: attrDays ? Math.max(1, attrDays.value_int) : 14,
    verification_status: anyNeedsVerification ? 'NEEDS_VERIFICATION' : 'VERIFIED',
    resolved_from_db: matched.length > 0,
  };
}

export function defaultPlacementSlotForCampaignType(type: AdCampaignType): AdPlacementSlot {
  switch (type) {
    case 'banner':
      return 'hero_banner';
    case 'featured_store':
    case 'vendor_profile':
      return 'featured_store_row';
    case 'featured_event':
      return 'featured_event_slot';
    case 'geo_promotion':
      return 'geo_spotlight';
    case 'sponsored_product':
    case 'service':
    case 'discount_campaign':
    default:
      return 'sponsored_product_slot';
  }
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isCampaignWithinSchedule(
  campaign: Pick<AdCampaignRecord, 'status' | 'scheduled_start_at' | 'scheduled_end_at'>,
  nowIso: string
): boolean {
  if (campaign.status !== 'ACTIVE' && campaign.status !== 'SCHEDULED') return false;
  const nowMs = Date.parse(nowIso);
  const startMs = Date.parse(campaign.scheduled_start_at);
  if (Number.isFinite(startMs) && nowMs < startMs) return false;
  if (campaign.scheduled_end_at) {
    const endMs = Date.parse(campaign.scheduled_end_at);
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return campaign.status === 'ACTIVE' || (campaign.status === 'SCHEDULED' && nowMs >= startMs);
}

export function computeCampaignRemainingBudgets(
  campaign: Pick<
    AdCampaignRecord,
    'total_budget_minor' | 'spent_minor' | 'daily_budget_minor' | 'today_spent_minor' | 'today_spend_date'
  >,
  todayDate: string
): {
  remaining_total_minor: number;
  remaining_daily_minor: number;
  effective_remaining_minor: number;
  today_spent_effective_minor: number;
} {
  const remainingTotal =
    campaign.total_budget_minor > 0
      ? Math.max(0, campaign.total_budget_minor - campaign.spent_minor)
      : Number.MAX_SAFE_INTEGER;
  const todaySpentEffective =
    campaign.today_spend_date === todayDate ? Math.max(0, campaign.today_spent_minor) : 0;
  const remainingDaily =
    campaign.daily_budget_minor > 0
      ? Math.max(0, campaign.daily_budget_minor - todaySpentEffective)
      : Number.MAX_SAFE_INTEGER;
  return {
    remaining_total_minor: remainingTotal,
    remaining_daily_minor: remainingDaily,
    effective_remaining_minor: Math.min(remainingTotal, remainingDaily),
    today_spent_effective_minor: todaySpentEffective,
  };
}

export function doesCampaignMatchContext(
  campaign: AdCampaignRecord,
  filter?: {
    placement_slot?: string | null;
    county?: string | null;
    town?: string | null;
    vertical?: string | null;
    query?: string | null;
    lat?: number | null;
    lng?: number | null;
  }
): { matches: boolean; relevance_score: number } {
  if (
    filter?.placement_slot &&
    filter.placement_slot !== 'all' &&
    campaign.placement_slot !== filter.placement_slot
  ) {
    return { matches: false, relevance_score: 0 };
  }

  let relevance = 0;

  if (
    filter?.vertical &&
    filter.vertical !== 'All' &&
    campaign.target_vertical &&
    campaign.target_vertical.trim().toLowerCase() !== 'all'
  ) {
    if (campaign.target_vertical.trim().toLowerCase() !== filter.vertical.trim().toLowerCase()) {
      return { matches: false, relevance_score: 0 };
    }
    relevance += 20;
  }

  if (
    filter?.county &&
    filter.county !== 'All' &&
    campaign.target_county &&
    campaign.target_county.trim().toLowerCase() !== 'all'
  ) {
    const campCounty = campaign.target_county.trim().toLowerCase();
    const reqCounty = filter.county.trim().toLowerCase();
    if (campCounty !== reqCounty) {
      return { matches: false, relevance_score: 0 };
    }
    relevance += 25;
  }

  if (filter?.town && campaign.target_town) {
    if (campaign.target_town.trim().toLowerCase() === filter.town.trim().toLowerCase()) {
      relevance += 15;
    }
  }

  if (
    campaign.radius_km &&
    campaign.radius_km > 0 &&
    typeof campaign.target_lat === 'number' &&
    typeof campaign.target_lng === 'number' &&
    typeof filter?.lat === 'number' &&
    typeof filter?.lng === 'number'
  ) {
    const dist = haversineKm(campaign.target_lat, campaign.target_lng, filter.lat, filter.lng);
    if (dist > campaign.radius_km) {
      return { matches: false, relevance_score: 0 };
    }
    relevance += Math.max(5, Math.round(25 - dist));
  }

  const q = String(filter?.query || '').trim().toLowerCase();
  if (q) {
    const haystack = [
      campaign.name,
      campaign.creative_title,
      campaign.creative_description || '',
      campaign.shop_name || '',
      campaign.target_county || '',
      campaign.target_town || '',
      campaign.target_vertical || '',
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) {
      return { matches: false, relevance_score: 0 };
    }
    relevance += 30;
  }

  return { matches: true, relevance_score: relevance };
}

export function selectSponsoredPlacementSlots(opts: {
  campaigns: readonly AdCampaignRecord[];
  walletBalancesByBusiness?: ReadonlyMap<string, number>;
  nowIso: string;
  placement_slot?: AdPlacementSlot | 'all';
  county?: string | null;
  town?: string | null;
  vertical?: string | null;
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  limit?: number;
}): SponsoredSlotItem[] {
  const todayDate = opts.nowIso.slice(0, 10);
  const limit = Math.max(1, Math.min(20, opts.limit ?? 8));

  const scored: Array<{ campaign: AdCampaignRecord; score: number }> = [];

  for (const camp of opts.campaigns) {
    if (!isCampaignWithinSchedule(camp, opts.nowIso)) continue;
    const isPrepaidFlatEvent = camp.campaign_type === 'featured_event' && camp.bid_minor === 0;
    if (!isPrepaidFlatEvent) {
      const budget = computeCampaignRemainingBudgets(camp, todayDate);
      if (budget.effective_remaining_minor <= 0) continue;

      if (opts.walletBalancesByBusiness) {
        const walletBal = opts.walletBalancesByBusiness.get(camp.business_id) ?? 0;
        if (camp.pricing_model !== 'CPA' && walletBal <= 0) continue;
        if (camp.pricing_model === 'CPC' && camp.bid_minor > 0 && walletBal < camp.bid_minor) continue;
      }
    }

    const match = doesCampaignMatchContext(camp, opts);
    if (!match.matches) continue;

    const bidWeight = Math.min(500, Math.round(camp.bid_minor / 50));
    const score = (camp.priority_score || 100) + bidWeight + match.relevance_score;
    scored.push({ campaign: camp, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.campaign.bid_minor !== a.campaign.bid_minor) {
      return b.campaign.bid_minor - a.campaign.bid_minor;
    }
    return a.campaign.id.localeCompare(b.campaign.id);
  });

  return scored.slice(0, limit).map(({ campaign }, index) => ({
    campaign_id: campaign.id,
    business_id: campaign.business_id,
    branch_id: campaign.branch_id,
    campaign_type: campaign.campaign_type,
    placement_slot: campaign.placement_slot,
    pricing_model: campaign.pricing_model,
    is_sponsored: true,
    sponsored_label:
      campaign.campaign_type === 'featured_event'
        ? 'Promoted Event'
        : campaign.campaign_type === 'featured_store' || campaign.campaign_type === 'vendor_profile'
          ? 'Featured Store'
          : 'Sponsored',
    slot_rank: index + 1,
    creative_title: campaign.creative_title,
    creative_description: campaign.creative_description ?? null,
    creative_image_url: campaign.creative_image_url ?? null,
    creative_media_type: campaign.creative_media_type ?? 'image',
    creative_video_url: campaign.creative_video_url ?? null,
    shop_name: campaign.shop_name ?? null,
    store_slug: campaign.store_slug ?? null,
    target_county: campaign.target_county ?? null,
    target_town: campaign.target_town ?? null,
    target_vertical: campaign.target_vertical ?? null,
    target_sku_id: campaign.target_sku_id ?? null,
    target_service_id: campaign.target_service_id ?? null,
    target_event_id: campaign.target_event_id ?? null,
    promo_code: campaign.promo_code ?? null,
    discount_pct: Number(campaign.discount_pct || 0),
    original_price_minor: campaign.original_price_minor ?? null,
    promo_price_minor: campaign.promo_price_minor ?? null,
    promo_badge: campaign.promo_badge ?? null,
    cta_label: campaign.cta_label ?? null,
    cta_url: campaign.cta_url ?? null,
  }));
}

/**
 * Ensures organic items stay in strict cheapest-first order and are never polluted by sponsored items.
 */
export function sortOrganicListingsCheapestFirst<T extends { price_minor: number; is_sponsored?: boolean }>(
  organicItems: readonly T[]
): T[] {
  return organicItems
    .filter((item) => !item.is_sponsored)
    .sort((a, b) => a.price_minor - b.price_minor);
}

const KNOWN_BOT_UA_RE =
  /\b(bot|crawl|crawler|spider|slurp|headless|puppeteer|playwright|selenium|phantomjs|wget|curl|python-requests|httpclient|scrapy|go-http-client|axios|node-fetch|postman|insomnia)\b/i;

export function evaluateAdBotRisk(opts: {
  eventType: AdTelemetryEventType;
  userAgent: string | null | undefined;
  acceptLanguage?: string | null;
  viewerHash: string;
  existingBucket: AdDedupBucketRecord | null;
  nowEpochSec: number;
  config: ResolvedAdConfig;
}): AdBotEvaluationResult {
  const ua = String(opts.userAgent || '').trim();
  if (!ua || ua.length < 8) {
    return { is_bot: true, reason: 'MISSING_OR_SHORT_UA', risk_score: 95 };
  }

  if (KNOWN_BOT_UA_RE.test(ua)) {
    return { is_bot: true, reason: 'KNOWN_BOT_USER_AGENT', risk_score: 100 };
  }

  if (!opts.viewerHash || opts.viewerHash.length < 8) {
    return { is_bot: true, reason: 'INVALID_VIEWER_FINGERPRINT', risk_score: 85 };
  }

  const cooldownSec =
    opts.eventType === 'CLICK'
      ? opts.config.bot_click_cooldown_sec
      : opts.config.bot_impression_cooldown_sec;

  if (opts.existingBucket && opts.existingBucket.expires_at_sec > opts.nowEpochSec) {
    const elapsed = opts.nowEpochSec - opts.existingBucket.last_hit_sec;
    if (elapsed >= 0 && elapsed < cooldownSec) {
      return {
        is_bot: true,
        reason: opts.eventType === 'CLICK' ? 'DUPLICATE_CLICK_COOLDOWN' : 'DUPLICATE_IMPRESSION_COOLDOWN',
        risk_score: 80,
      };
    }

    const windowAge = opts.nowEpochSec - opts.existingBucket.window_start_sec;
    if (windowAge <= 3600 && opts.existingBucket.hit_count >= opts.config.bot_hourly_viewer_burst_cap) {
      return { is_bot: true, reason: 'HOURLY_BURST_CAP_EXCEEDED', risk_score: 90 };
    }
  }

  return { is_bot: false, reason: null, risk_score: 5 };
}

export function computeTelemetryBillingMinor(opts: {
  campaign: Pick<
    AdCampaignRecord,
    'pricing_model' | 'bid_minor' | 'cpm_micro_units' | 'daily_budget_minor' | 'total_budget_minor' | 'spent_minor' | 'today_spent_minor' | 'today_spend_date'
  >;
  eventType: AdTelemetryEventType;
  isBot: boolean;
  walletBalanceMinor: number;
  config: ResolvedAdConfig;
  taxRules?: readonly TaxRateRuleRow[];
  todayDate: string;
}): {
  billed_minor: number;
  tax_minor: number;
  total_debit_minor: number;
  next_cpm_micro_units: number;
  budget_exhausted: boolean;
} {
  if (opts.isBot) {
    return {
      billed_minor: 0,
      tax_minor: 0,
      total_debit_minor: 0,
      next_cpm_micro_units: opts.campaign.cpm_micro_units,
      budget_exhausted: false,
    };
  }

  let baseCharge = 0;
  let nextCpmMicro = Math.max(0, Math.round(opts.campaign.cpm_micro_units || 0));

  if (opts.campaign.pricing_model === 'CPC' && opts.eventType === 'CLICK') {
    baseCharge = Math.max(0, Math.round(opts.campaign.bid_minor));
  } else if (opts.campaign.pricing_model === 'CPM' && opts.eventType === 'IMPRESSION') {
    // 1 impression * (bid per 1000) in milli-minor units (1/1000 minor) -> exact integer accounting
    nextCpmMicro += Math.max(0, Math.round(opts.campaign.bid_minor));
    baseCharge = Math.floor(nextCpmMicro / 1000);
    nextCpmMicro = nextCpmMicro % 1000;
  } else {
    // CPA bills on conversion, or non-matching event type (impression on CPC / click on CPM)
    return {
      billed_minor: 0,
      tax_minor: 0,
      total_debit_minor: 0,
      next_cpm_micro_units: nextCpmMicro,
      budget_exhausted: false,
    };
  }

  const budget = computeCampaignRemainingBudgets(opts.campaign, opts.todayDate);
  const capped = Math.min(baseCharge, budget.effective_remaining_minor, Math.max(0, opts.walletBalanceMinor));

  if (capped <= 0) {
    return {
      billed_minor: 0,
      tax_minor: 0,
      total_debit_minor: 0,
      next_cpm_micro_units: nextCpmMicro,
      budget_exhausted: true,
    };
  }

  let taxMinor = 0;
  if (opts.config.tax_applicable && opts.taxRules && opts.taxRules.length > 0) {
    const rule = resolveEffectiveTaxRule([...opts.taxRules], 'B', opts.todayDate);
    if (rule && rule.rate_bps > 0) {
      taxMinor = Math.round((capped * rule.rate_bps) / 10_000);
    }
  }

  // Ensure combined debit fits wallet balance
  let finalBilled = capped;
  let finalTax = taxMinor;
  if (finalBilled + finalTax > opts.walletBalanceMinor && finalTax > 0) {
    const scale = opts.walletBalanceMinor / (finalBilled + finalTax);
    finalBilled = Math.max(0, Math.floor(finalBilled * scale));
    finalTax = Math.max(0, opts.walletBalanceMinor - finalBilled);
  }

  const totalDebit = finalBilled + finalTax;
  const remainingAfter = budget.remaining_total_minor - totalDebit;

  return {
    billed_minor: finalBilled,
    tax_minor: finalTax,
    total_debit_minor: totalDebit,
    next_cpm_micro_units: nextCpmMicro,
    budget_exhausted: remainingAfter <= 0,
  };
}

export function computeCpaChargeMinor(opts: {
  campaign: Pick<
    AdCampaignRecord,
    'pricing_model' | 'bid_minor' | 'daily_budget_minor' | 'total_budget_minor' | 'spent_minor' | 'today_spent_minor' | 'today_spend_date'
  >;
  walletBalanceMinor: number;
  config: ResolvedAdConfig;
  taxRules?: readonly TaxRateRuleRow[];
  todayDate: string;
}): { cpa_fee_minor: number; tax_minor: number; total_debit_minor: number } {
  if (opts.campaign.pricing_model !== 'CPA') {
    return { cpa_fee_minor: 0, tax_minor: 0, total_debit_minor: 0 };
  }
  const budget = computeCampaignRemainingBudgets(opts.campaign, opts.todayDate);
  const fee = Math.min(
    Math.max(0, Math.round(opts.campaign.bid_minor)),
    budget.effective_remaining_minor,
    Math.max(0, opts.walletBalanceMinor)
  );
  if (fee <= 0) {
    return { cpa_fee_minor: 0, tax_minor: 0, total_debit_minor: 0 };
  }
  let taxMinor = 0;
  if (opts.config.tax_applicable && opts.taxRules && opts.taxRules.length > 0) {
    const rule = resolveEffectiveTaxRule([...opts.taxRules], 'B', opts.todayDate);
    if (rule && rule.rate_bps > 0) {
      taxMinor = Math.round((fee * rule.rate_bps) / 10_000);
    }
  }
  if (fee + taxMinor > opts.walletBalanceMinor) {
    taxMinor = Math.max(0, opts.walletBalanceMinor - fee);
  }
  return { cpa_fee_minor: fee, tax_minor: taxMinor, total_debit_minor: fee + taxMinor };
}

export function computeCampaignAnalyticsRow(campaign: AdCampaignRecord): CampaignAnalyticsRow {
  const impressions = Math.max(0, Number(campaign.impressions_count || 0));
  const clicks = Math.max(0, Number(campaign.valid_clicks_count || 0));
  const bots = Math.max(0, Number(campaign.bot_filtered_count || 0));
  const conversions = Math.max(0, Number(campaign.conversions_count || 0));
  const spent = Math.max(0, Number(campaign.spent_minor || 0));
  const revenue = Math.max(0, Number(campaign.attributed_revenue_minor || 0));
  const totalBudget = Math.max(0, Number(campaign.total_budget_minor || 0));

  const ctrBps = impressions > 0 ? Math.min(10_000, Math.round((clicks * 10_000) / impressions)) : 0;
  const convRateBps = clicks > 0 ? Math.min(10_000, Math.round((conversions * 10_000) / clicks)) : 0;
  const effectiveCpc = clicks > 0 ? Math.round(spent / clicks) : 0;
  const effectiveCpm = impressions > 0 ? Math.round((spent * 1000) / impressions) : 0;
  const effectiveCpa = conversions > 0 ? Math.round(spent / conversions) : 0;
  const roasBps = spent > 0 ? Math.round((revenue * 10_000) / spent) : 0;
  const roasMultiple = spent > 0 ? Math.round((revenue / spent) * 100) / 100 : 0;

  return {
    campaign_id: campaign.id,
    name: campaign.name,
    campaign_type: campaign.campaign_type,
    placement_slot: campaign.placement_slot,
    pricing_model: campaign.pricing_model,
    status: campaign.status,
    bid_minor: campaign.bid_minor,
    total_budget_minor: totalBudget,
    spent_minor: spent,
    remaining_budget_minor: totalBudget > 0 ? Math.max(0, totalBudget - spent) : 0,
    impressions_count: impressions,
    valid_clicks_count: clicks,
    bot_filtered_count: bots,
    conversions_count: conversions,
    attributed_revenue_minor: revenue,
    ctr_bps: ctrBps,
    conversion_rate_bps: convRateBps,
    effective_cpc_minor: effectiveCpc,
    effective_cpm_minor: effectiveCpm,
    effective_cpa_minor: effectiveCpa,
    roas_bps: roasBps,
    roas_multiple: roasMultiple,
    net_return_minor: revenue - spent,
  };
}

export function computeAdAnalyticsSummary(
  campaigns: readonly AdCampaignRecord[],
  dailyMetrics: readonly AdDailyMetricRecord[]
): AdAnalyticsSummary {
  const rows = campaigns.map(computeCampaignAnalyticsRow);
  const totalImpr = rows.reduce((s, r) => s + r.impressions_count, 0);
  const totalClicks = rows.reduce((s, r) => s + r.valid_clicks_count, 0);
  const totalBots = rows.reduce((s, r) => s + r.bot_filtered_count, 0);
  const totalConvs = rows.reduce((s, r) => s + r.conversions_count, 0);
  const totalSpend = rows.reduce((s, r) => s + r.spent_minor, 0);
  const totalRev = rows.reduce((s, r) => s + r.attributed_revenue_minor, 0);

  return {
    total_campaigns: rows.length,
    active_campaigns: rows.filter((r) => r.status === 'ACTIVE').length,
    total_impressions: totalImpr,
    total_valid_clicks: totalClicks,
    total_bot_filtered: totalBots,
    total_conversions: totalConvs,
    total_spend_minor: totalSpend,
    total_attributed_revenue_minor: totalRev,
    overall_ctr_bps:
      totalImpr > 0 ? Math.min(10_000, Math.round((totalClicks * 10_000) / totalImpr)) : 0,
    overall_conversion_rate_bps:
      totalClicks > 0 ? Math.min(10_000, Math.round((totalConvs * 10_000) / totalClicks)) : 0,
    overall_roas_bps: totalSpend > 0 ? Math.round((totalRev * 10_000) / totalSpend) : 0,
    overall_roas_multiple: totalSpend > 0 ? Math.round((totalRev / totalSpend) * 100) / 100 : 0,
    campaigns: rows,
    daily_metrics: [...dailyMetrics],
  };
}

export interface AdClickTokenPayload {
  cid: string; // campaign_id
  bid: string; // business_id
  evt: string; // click event id
  iat: number; // issued_at epoch sec
  exp: number; // expires_at epoch sec
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signAdClickToken(
  payload: AdClickTokenPayload,
  secret: string
): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const mac = await hmacSha256Hex(secret, body);
  return `${body}.${mac.slice(0, 32)}`;
}

export async function verifyAdClickToken(
  token: string,
  secret: string
): Promise<{ valid: boolean; payload: AdClickTokenPayload | null }> {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, payload: null };
  }
  const [body, sigPrefix] = parts;
  const expected = (await hmacSha256Hex(secret, body)).slice(0, 32);
  if (sigPrefix.length !== expected.length) {
    return { valid: false, payload: null };
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= sigPrefix.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) return { valid: false, payload: null };

  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as AdClickTokenPayload;
    if (!parsed || !parsed.cid || !parsed.bid || !parsed.evt) {
      return { valid: false, payload: null };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, payload: null };
  }
}

function buildJournalBridgeResult(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  entryDate: string;
  sourceType: ErpJournalSourceType;
  sourceId: string;
  memo: string;
  lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag?: string;
  }>;
  createdBy: string;
  createdAt: string;
}): { postingInput: PostingJournalInput; erpEntry: JournalEntryRecord } {
  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: opts.sourceType,
    source_id: opts.sourceId,
    memo: opts.memo,
    lines: opts.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: opts.sourceType,
    source_id: opts.sourceId,
    memo: erpEntry.memo,
    lines: opts.lines,
    entry_kind: 'STANDARD',
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  };

  return { postingInput, erpEntry };
}

/**
 * M-Pesa / Bank Ad Wallet Top-Up Journal:
 *   Dr 1365 Prepaid Advertising & Promotion Wallet
 *   Cr 1020 M-Pesa (or 1030 Bank / 1010 Cash)
 */
export function buildAdWalletTopupJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  txId: string;
  amountMinor: number;
  mpesaReceipt?: string | null;
  channel?: 'mpesa' | 'bank' | 'cash';
  coa?: readonly AdCoaAccountLike[];
  entryDate: string;
  createdBy: string;
  createdAt: string;
}) {
  const amt = Math.max(0, Math.round(opts.amountMinor));
  if (amt <= 0) return null;
  const creditAcct = resolveAdPaymentAccountCode(opts.channel || 'mpesa', opts.coa);
  const refLabel = opts.mpesaReceipt ? ` (${opts.mpesaReceipt})` : '';
  return buildJournalBridgeResult({
    journalId: opts.journalId,
    businessId: opts.businessId,
    branchId: opts.branchId,
    legalEntityId: opts.legalEntityId,
    entryDate: opts.entryDate,
    sourceType: 'AD_WALLET_TOPUP',
    sourceId: opts.txId,
    memo: `Ad wallet top-up${refLabel}`,
    lines: [
      {
        account_code: AD_WALLET_PREPAID_ACCOUNT_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Prepaid Ad Wallet funding${refLabel}`,
        dimension_tag: opts.branchId,
      },
      {
        account_code: creditAcct,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `M-Pesa payment for Ad Wallet${refLabel}`,
        dimension_tag: opts.branchId,
      },
    ],
    createdBy: opts.createdBy,
    createdAt: opts.createdAt,
  });
}

/**
 * Ad Spend Recognition Journal (CPC click, CPM impression billing, or CPA conversion):
 *   Dr 5268 Advertising & Campaign Marketing Expense (billed_minor)
 *   Dr 1350 Claimable Input VAT (tax_minor, if tax applicable)
 *   Cr 1365 Prepaid Advertising & Promotion Wallet (billed_minor + tax_minor)
 */
export function buildAdSpendJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  campaignId: string;
  campaignName: string;
  sourceId: string;
  billedMinor: number;
  taxMinor: number;
  entryDate: string;
  createdBy: string;
  createdAt: string;
}) {
  const net = Math.max(0, Math.round(opts.billedMinor));
  const tax = Math.max(0, Math.round(opts.taxMinor));
  const total = net + tax;
  if (total <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: AD_MARKETING_EXPENSE_ACCOUNT_CODE,
      debit_minor: net,
      credit_minor: 0,
      line_memo: `Ad campaign spend: ${opts.campaignName}`,
      dimension_tag: opts.campaignId,
    },
  ];

  if (tax > 0) {
    lines.push({
      account_code: AD_VAT_INPUT_ACCOUNT_CODE,
      debit_minor: tax,
      credit_minor: 0,
      line_memo: `Claimable Input VAT on ad spend (${opts.campaignName})`,
      dimension_tag: opts.campaignId,
    });
  }

  lines.push({
    account_code: AD_WALLET_PREPAID_ACCOUNT_CODE,
    debit_minor: 0,
    credit_minor: total,
    line_memo: `Deduct Prepaid Ad Wallet (${opts.campaignName})`,
    dimension_tag: opts.campaignId,
  });

  return buildJournalBridgeResult({
    journalId: opts.journalId,
    businessId: opts.businessId,
    branchId: opts.branchId,
    legalEntityId: opts.legalEntityId,
    entryDate: opts.entryDate,
    sourceType: 'AD_CAMPAIGN_SPEND',
    sourceId: opts.sourceId,
    memo: `Ad spend: ${opts.campaignName}`,
    lines,
    createdBy: opts.createdBy,
    createdAt: opts.createdAt,
  });
}

/**
 * Ad Wallet Refund Journal:
 *   Dr 1020 M-Pesa (or 1030 Bank)
 *   Cr 1365 Prepaid Advertising & Promotion Wallet
 */
export function buildAdWalletRefundJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  txId: string;
  amountMinor: number;
  reason?: string | null;
  channel?: 'mpesa' | 'bank' | 'cash';
  coa?: readonly AdCoaAccountLike[];
  entryDate: string;
  createdBy: string;
  createdAt: string;
}) {
  const amt = Math.max(0, Math.round(opts.amountMinor));
  if (amt <= 0) return null;
  const debitAcct = resolveAdPaymentAccountCode(opts.channel || 'mpesa', opts.coa);
  return buildJournalBridgeResult({
    journalId: opts.journalId,
    businessId: opts.businessId,
    branchId: opts.branchId,
    legalEntityId: opts.legalEntityId,
    entryDate: opts.entryDate,
    sourceType: 'AD_WALLET_REFUND',
    sourceId: opts.txId,
    memo: `Ad wallet refund${opts.reason ? `: ${opts.reason}` : ''}`,
    lines: [
      {
        account_code: debitAcct,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Ad wallet refund payout`,
        dimension_tag: opts.branchId,
      },
      {
        account_code: AD_WALLET_PREPAID_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Release Prepaid Ad Wallet balance`,
        dimension_tag: opts.branchId,
      },
    ],
    createdBy: opts.createdBy,
    createdAt: opts.createdAt,
  });
}

/**
 * Paid Event Promotion Journal:
 *   Dr 5268 Advertising & Campaign Marketing Expense (fee_minor)
 *   Dr 1350 Claimable Input VAT (tax_minor, if > 0)
 *   Cr 1365 Prepaid Ad Wallet (if wallet-paid) OR Cr 1020 M-Pesa (if STK direct)
 */
export function buildEventBoostJournalData(opts: {
  journalId: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  promoId: string;
  eventTitle: string;
  feeMinor: number;
  taxMinor: number;
  paymentMethod: 'WALLET' | 'MPESA_STK';
  mpesaReceipt?: string | null;
  coa?: readonly AdCoaAccountLike[];
  entryDate: string;
  createdBy: string;
  createdAt: string;
}) {
  const net = Math.max(0, Math.round(opts.feeMinor));
  const tax = Math.max(0, Math.round(opts.taxMinor));
  const total = net + tax;
  if (total <= 0) return null;

  const creditAcct =
    opts.paymentMethod === 'WALLET'
      ? AD_WALLET_PREPAID_ACCOUNT_CODE
      : resolveAdPaymentAccountCode('mpesa', opts.coa);

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: AD_MARKETING_EXPENSE_ACCOUNT_CODE,
      debit_minor: net,
      credit_minor: 0,
      line_memo: `Paid event promotion: ${opts.eventTitle}`,
      dimension_tag: opts.promoId,
    },
  ];

  if (tax > 0) {
    lines.push({
      account_code: AD_VAT_INPUT_ACCOUNT_CODE,
      debit_minor: tax,
      credit_minor: 0,
      line_memo: `Input VAT on event promotion (${opts.eventTitle})`,
      dimension_tag: opts.promoId,
    });
  }

  lines.push({
    account_code: creditAcct,
    debit_minor: 0,
    credit_minor: total,
    line_memo:
      opts.paymentMethod === 'WALLET'
        ? `Deduct Ad Wallet for event boost`
        : `M-Pesa STK payment for event boost${opts.mpesaReceipt ? ` (${opts.mpesaReceipt})` : ''}`,
    dimension_tag: opts.promoId,
  });

  return buildJournalBridgeResult({
    journalId: opts.journalId,
    businessId: opts.businessId,
    branchId: opts.branchId,
    legalEntityId: opts.legalEntityId,
    entryDate: opts.entryDate,
    sourceType: 'EVENT_BOOST',
    sourceId: opts.promoId,
    memo: `Paid event promotion: ${opts.eventTitle}`,
    lines,
    createdBy: opts.createdBy,
    createdAt: opts.createdAt,
  });
}
