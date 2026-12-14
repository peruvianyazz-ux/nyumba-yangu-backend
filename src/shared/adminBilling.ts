import { BUSINESS_VERTICALS, normalizeBusinessVerticalId } from './businessVerticals.ts';
import { omitCallbackTokenHash } from './darajaCrypto.ts';
import {
  resolveEffectiveBusinessEntitlements,
  resolveFreeSkuLimitForVertical,
} from './subscriptionEntitlements.ts';
import {
  SUBSCRIPTION_TIER_ORDER,
  resolveSubscriptionTierSpec,
} from './syncCore.ts';
import type {
  AdminAuditLogEntry,
  AdminDeepSummaryResponse,
  AdminVendorDirectoryRow,
  BusinessSubscriptionPayment,
  FailedStkLogEntry,
  LocalEvent,
  MpesaPaymentRecord,
  PlatformPricingConfig,
  SponsoredAd,
  StkPaymentPurpose,
  SubscriptionPaymentMethod,
  SubscriptionTierId,
  VendorProfile,
  VendorSubscriptionOverride,
} from './types.ts';

export interface VendorUsageSummaryInput {
  uid: string;
  username: string;
  admin: boolean;
  approved: boolean;
  created: string;
  vendorProfile: VendorProfile | null;
  storedTier: SubscriptionTierId | string | null | undefined;
  billing: 'monthly' | 'annual' | string | null | undefined;
  paidUntil?: string | null;
  growthTrialStartedAt?: string | null;
  growthTrialEndsAt?: string | null;
  skuCount: number;
  staffCount: number;
  managerCount: number;
  pausedStaffCount?: number;
  managed?: boolean;
  etimsEnabled?: boolean;
  etimsExpiresAt?: string | null;
  etimsSource?: string | null;
  etimsOverrideReason?: string | null;
  override?: VendorSubscriptionOverride | null;
}

const CHANNEL_LABELS: Record<SubscriptionPaymentMethod | string, string> = {
  mpesa_stk: 'M-Pesa STK Push',
  mpesa_manual: 'Manual M-Pesa Till/Paybill',
  cash: 'Cash at Counter / Agent',
  bank_transfer: 'Bank Transfer / PesaLink',
  card: 'Card / PDQ',
};

const PURPOSE_LABELS: Record<StkPaymentPurpose, string> = {
  SUBSCRIPTION: 'POS Subscriptions',
  ETIMS_ADDON: 'KRA eTIMS Add-on',
  AD_PROMOTION: 'Ad Promotions',
  EVENT_BOOST: 'Event Boosts',
  SMS_BUNDLE: 'SMS Bundles',
  ONBOARDING_FEE: 'Onboarding Fees',
  POS_SALE: 'Shop POS Checkouts',
};

const PLATFORM_PURPOSES: StkPaymentPurpose[] = [
  'SUBSCRIPTION',
  'ETIMS_ADDON',
  'AD_PROMOTION',
  'EVENT_BOOST',
  'SMS_BUNDLE',
  'ONBOARDING_FEE',
];

function inferMpesaPurpose(mp: MpesaPaymentRecord): StkPaymentPurpose {
  if (mp.payment_purpose) return mp.payment_purpose;
  const adId = String(mp.ad_id || '');
  if (adId.startsWith('etims:')) return 'ETIMS_ADDON';
  if (adId.startsWith('sub:')) return 'SUBSCRIPTION';
  if (adId.startsWith('event:')) return 'EVENT_BOOST';
  if (adId.startsWith('sms:')) return 'SMS_BUNDLE';
  if (adId.startsWith('onboarding:')) return 'ONBOARDING_FEE';
  if (adId.startsWith('pos:')) return 'POS_SALE';
  return 'AD_PROMOTION';
}

export function buildAdminDeepSummary(opts: {
  vendorsInput: VendorUsageSummaryInput[];
  subscriptionPayments: BusinessSubscriptionPayment[];
  overrides: VendorSubscriptionOverride[];
  mpesaPayments: MpesaPaymentRecord[];
  failedStkLogs?: FailedStkLogEntry[];
  adminAuditLogs?: AdminAuditLogEntry[];
  ads: SponsoredAd[];
  events: LocalEvent[];
  pricing: PlatformPricingConfig;
  nowIso: string;
  nowMs?: number;
}): AdminDeepSummaryResponse {
  const nowMs = opts.nowMs ?? Date.now();
  const payments = [...opts.subscriptionPayments].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );

  let subscriptionsCollectedKes = 0;
  let subscriptionsPendingKes = 0;
  let subscriptionsPaidCount = 0;
  let subscriptionsPendingCount = 0;
  let discountGrantedKes = 0;

  const channelMap = new Map<
    string,
    {
      method: SubscriptionPaymentMethod | string;
      label: string;
      collected_kes: number;
      pending_kes: number;
      paid_count: number;
      pending_count: number;
    }
  >();
  for (const methodKey of ['mpesa_stk', 'cash', 'mpesa_manual', 'bank_transfer', 'card'] as const) {
    channelMap.set(methodKey, {
      method: methodKey,
      label: CHANNEL_LABELS[methodKey],
      collected_kes: 0,
      pending_kes: 0,
      paid_count: 0,
      pending_count: 0,
    });
  }

  const tierRevMap = new Map<
    SubscriptionTierId,
    { tier: SubscriptionTierId; label: string; collected_kes: number; paid_count: number; active_businesses: number }
  >();
  for (const tid of SUBSCRIPTION_TIER_ORDER) {
    const spec = resolveSubscriptionTierSpec(tid, opts.pricing);
    tierRevMap.set(tid, {
      tier: tid,
      label: spec.label,
      collected_kes: 0,
      paid_count: 0,
      active_businesses: 0,
    });
  }

  const purposeMap = new Map<
    StkPaymentPurpose,
    {
      purpose: StkPaymentPurpose;
      label: string;
      collected_kes: number;
      paid_count: number;
      failed_count: number;
    }
  >();
  for (const purpose of PLATFORM_PURPOSES) {
    purposeMap.set(purpose, {
      purpose,
      label: PURPOSE_LABELS[purpose],
      collected_kes: 0,
      paid_count: 0,
      failed_count: 0,
    });
  }

  const monthMap = new Map<
    string,
    { month: string; subscriptions_kes: number; ads_events_kes: number; total_kes: number }
  >();
  const ensureMonth = (iso: string) => {
    const month = String(iso || '').slice(0, 7) || opts.nowIso.slice(0, 7);
    let rec = monthMap.get(month);
    if (!rec) {
      rec = { month, subscriptions_kes: 0, ads_events_kes: 0, total_kes: 0 };
      monthMap.set(month, rec);
    }
    return rec;
  };

  for (const p of payments) {
    const amt = Math.max(0, Math.round(Number(p.amount_kes || 0)));
    const disc = Math.max(0, Math.round(Number(p.discount_kes || 0)));
    const chKey = p.method || 'mpesa_stk';
    if (!channelMap.has(chKey)) {
      channelMap.set(chKey, {
        method: chKey,
        label: CHANNEL_LABELS[chKey] || chKey,
        collected_kes: 0,
        pending_kes: 0,
        paid_count: 0,
        pending_count: 0,
      });
    }
    const ch = channelMap.get(chKey)!;

    const pPurpose = p.payment_purpose || 'SUBSCRIPTION';
    const pRow = purposeMap.get(pPurpose);

    if (p.status === 'paid') {
      subscriptionsCollectedKes += amt;
      subscriptionsPaidCount += 1;
      discountGrantedKes += disc;
      ch.collected_kes += amt;
      ch.paid_count += 1;

      if (pRow) {
        pRow.collected_kes += amt;
        pRow.paid_count += 1;
      }

      const tRow = tierRevMap.get(p.tier);
      if (tRow) {
        tRow.collected_kes += amt;
        tRow.paid_count += 1;
      }
      const mRow = ensureMonth(p.paid_at || p.created_at);
      mRow.subscriptions_kes += amt;
      mRow.total_kes += amt;
    } else if (p.status === 'pending') {
      subscriptionsPendingKes += amt;
      subscriptionsPendingCount += 1;
      ch.pending_kes += amt;
      ch.pending_count += 1;
    } else if (p.status === 'failed' && pRow) {
      pRow.failed_count += 1;
    }
  }

  let adsCollectedKes = 0;
  let adsPaidCount = 0;
  let eventsCollectedKes = 0;
  let eventsPaidCount = 0;
  const completedMpesaIds = new Set<string>();
  const synthesizedFailedLogs: FailedStkLogEntry[] = [];

  for (const mp of opts.mpesaPayments) {
    const purpose = inferMpesaPurpose(mp);
    const pRow = purposeMap.get(purpose);
    if (mp.status === 'failed') {
      if (pRow && purpose !== 'SUBSCRIPTION') {
        pRow.failed_count += 1;
      }
      synthesizedFailedLogs.push({
        id: `stk_${mp.checkout_request_id}`,
        checkout_request_id: mp.checkout_request_id,
        owner_uid: mp.owner_uid,
        payment_purpose: purpose,
        phone: mp.phone,
        amount_kes: Math.max(0, Math.round(Number(mp.amount || 0))),
        result_code: mp.result_code,
        error_message: mp.result_desc || 'M-Pesa STK payment failed or cancelled',
        created_at: mp.updated || mp.created,
      });
      continue;
    }
    if (mp.status !== 'completed') continue;
    completedMpesaIds.add(mp.ad_id);
    const amt = Math.max(0, Math.round(Number(mp.amount || 0)));
    if (pRow && purpose !== 'SUBSCRIPTION') {
      pRow.collected_kes += amt;
      pRow.paid_count += 1;
    }
    const mRow = ensureMonth(mp.updated || mp.created);
    mRow.ads_events_kes += amt;
    mRow.total_kes += amt;
    if (purpose === 'EVENT_BOOST') {
      eventsCollectedKes += amt;
      eventsPaidCount += 1;
    } else if (purpose === 'AD_PROMOTION') {
      adsCollectedKes += amt;
      adsPaidCount += 1;
    }
  }

  for (const f of opts.failedStkLogs || []) {
    const pRow = purposeMap.get(f.payment_purpose);
    if (pRow && !f.checkout_request_id) {
      pRow.failed_count += 1;
    }
  }

  // Also include published paid vendor ads / featured events with recorded mpesa_receipt not already counted above
  for (const ad of opts.ads) {
    if (
      (ad.status === 'published' || ad.active) &&
      ad.mpesa_receipt &&
      !completedMpesaIds.has(ad.id) &&
      Number(ad.amount_kes || 0) > 0
    ) {
      const amt = Math.round(Number(ad.amount_kes || 0));
      adsCollectedKes += amt;
      adsPaidCount += 1;
      const pRow = purposeMap.get('AD_PROMOTION');
      if (pRow) {
        pRow.collected_kes += amt;
        pRow.paid_count += 1;
      }
      const mRow = ensureMonth(ad.updated);
      mRow.ads_events_kes += amt;
      mRow.total_kes += amt;
    }
  }
  for (const evt of opts.events) {
    if (evt.is_featured && evt.mpesa_receipt && !completedMpesaIds.has(`event:${evt.id}`)) {
      const amt = Math.round(Number(opts.pricing.event_boost_kes || 250));
      eventsCollectedKes += amt;
      eventsPaidCount += 1;
      const pRow = purposeMap.get('EVENT_BOOST');
      if (pRow) {
        pRow.collected_kes += amt;
        pRow.paid_count += 1;
      }
      const mRow = ensureMonth(evt.updated || evt.created);
      mRow.ads_events_kes += amt;
      mRow.total_kes += amt;
    }
  }

  const verticalSummaryMap = new Map<
    string,
    {
      business_type: string;
      free_sku_cap: number;
      total_businesses: number;
      paid_or_comped: number;
      total_skus: number;
    }
  >();
  for (const v of BUSINESS_VERTICALS) {
    verticalSummaryMap.set(v.id, {
      business_type: v.id,
      free_sku_cap: resolveFreeSkuLimitForVertical(v.id, opts.pricing),
      total_businesses: 0,
      paid_or_comped: 0,
      total_skus: 0,
    });
  }

  const vendorRows: AdminVendorDirectoryRow[] = [];
  let freeBusinesses = 0;
  let paidBusinesses = 0;
  let trialBusinesses = 0;
  let graceBusinesses = 0;
  let downgradedBusinesses = 0;
  let compedBusinesses = 0;
  let discountedBusinesses = 0;
  let exemptAccounts = 0;
  let nearCapBusinesses = 0;
  let mrrEstimateKes = 0;

  for (const item of opts.vendorsInput) {
    const businessType = normalizeBusinessVerticalId(item.vendorProfile?.business_type);
    const dummyStaff = Array.from({ length: Math.max(0, item.staffCount) }, (_, idx) => ({
      id: `st_${idx}`,
      role: (idx < item.managerCount ? 'manager' : 'cashier') as 'manager' | 'cashier',
      active: true,
    }));

    const ent = resolveEffectiveBusinessEntitlements({
      uid: item.uid,
      username: item.username,
      admin: item.admin,
      businessType,
      storedTier: item.storedTier,
      billing: item.billing,
      paidUntil: item.paidUntil,
      growthTrialStartedAt:
        item.growthTrialStartedAt ?? item.vendorProfile?.growth_trial_started_at ?? null,
      growthTrialEndsAt:
        item.growthTrialEndsAt ?? item.vendorProfile?.growth_trial_ends_at ?? null,
      etimsEnabled: item.etimsEnabled,
      etimsExpiresAt: item.etimsExpiresAt ?? null,
      etimsSource: item.etimsSource ?? null,
      etimsOverrideReason: item.etimsOverrideReason ?? null,
      pricing: opts.pricing,
      override: item.override,
      skuCount: item.skuCount,
      staff: dummyStaff,
      nowMs,
    });

    const tRow = tierRevMap.get(ent.effective_tier);
    if (tRow) tRow.active_businesses += 1;

    if (ent.exempt) exemptAccounts += 1;
    if (ent.comped) compedBusinesses += 1;
    if (ent.discount_pct > 0) discountedBusinesses += 1;
    if (ent.on_growth_trial && !ent.exempt) trialBusinesses += 1;
    if (ent.downgrade_stage === 'grace_period' && !ent.exempt) graceBusinesses += 1;
    if (ent.downgrade_stage === 'downgraded' && !ent.exempt) downgradedBusinesses += 1;

    if (ent.is_paid_active && !ent.exempt) {
      paidBusinesses += 1;
      const spec = resolveSubscriptionTierSpec(ent.effective_tier, opts.pricing);
      const discFactor = (100 - ent.discount_pct) / 100;
      const monthlyVal =
        ent.billing === 'annual' ? spec.annual_kes / 12 : spec.monthly_kes;
      mrrEstimateKes += Math.round(monthlyVal * discFactor);
    } else if (ent.effective_tier === 'free') {
      freeBusinesses += 1;
    }

    if (ent.near_sku_cap && !ent.exempt) {
      nearCapBusinesses += 1;
    }

    if (!ent.exempt) {
      const vEntry = verticalSummaryMap.get(businessType);
      if (vEntry) {
        vEntry.total_businesses += 1;
        if (ent.effective_tier !== 'free') vEntry.paid_or_comped += 1;
        vEntry.total_skus += item.skuCount;
      }
    }

    const utilPct =
      ent.max_skus !== null && ent.max_skus > 0
        ? Math.min(999, Math.round((item.skuCount / ent.max_skus) * 100))
        : 0;

    vendorRows.push({
      uid: item.uid,
      username: item.username,
      shop_name: item.vendorProfile?.shop_name || item.username,
      business_type: businessType,
      county: item.vendorProfile?.county,
      town: item.vendorProfile?.town,
      exempt: ent.exempt,
      exempt_reason: ent.exempt_reason,
      effective_tier: ent.effective_tier,
      stored_tier: ent.stored_tier,
      billing: ent.billing,
      paid_until: ent.paid_until,
      is_paid_active: ent.is_paid_active,
      on_growth_trial: ent.on_growth_trial,
      trial_ends_at: ent.trial_ends_at,
      downgrade_stage: ent.downgrade_stage,
      comped: ent.comped,
      discount_pct: ent.discount_pct,
      max_skus: ent.max_skus,
      max_users: ent.max_users,
      max_tills: ent.max_tills,
      max_managers: ent.max_managers,
      sku_count: item.skuCount,
      staff_count: item.staffCount,
      manager_count: item.managerCount,
      paused_staff_count: item.pausedStaffCount ?? ent.paused_staff_count,
      sku_utilization_pct: utilPct,
      near_sku_cap: ent.near_sku_cap,
      etims_enabled: ent.etims_enabled,
      etims_expires_at: ent.etims_expires_at,
      etims_source: ent.etims_source,
      etims_override_reason: ent.etims_override_reason,
      override: item.override || null,
      created: item.created,
    });
  }

  const nonExemptCount = Math.max(0, vendorRows.length - exemptAccounts);
  const payingOrCompedNonExempt = Math.max(0, nonExemptCount - freeBusinesses);
  const conversionRatePct =
    nonExemptCount > 0 ? Math.round((payingOrCompedNonExempt / nonExemptCount) * 1000) / 10 : 0;

  vendorRows.sort((a, b) => {
    if (a.near_sku_cap !== b.near_sku_cap) return a.near_sku_cap ? -1 : 1;
    if (a.sku_count !== b.sku_count) return b.sku_count - a.sku_count;
    return a.shop_name.localeCompare(b.shop_name);
  });

  const byMonth = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12);

  const failedLogMap = new Map<string, FailedStkLogEntry>();
  for (const log of [...(opts.failedStkLogs || []), ...synthesizedFailedLogs]) {
    const key = log.checkout_request_id || log.id;
    if (!failedLogMap.has(key)) {
      failedLogMap.set(key, log);
    }
  }
  const mergedFailedStkLogs = Array.from(failedLogMap.values())
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 150);

  const mergedAuditLogs = [...(opts.adminAuditLogs || [])]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 250);

  return {
    ok: true,
    generated_at: opts.nowIso,
    revenue: {
      subscriptions_collected_kes: subscriptionsCollectedKes,
      subscriptions_pending_kes: subscriptionsPendingKes,
      subscriptions_paid_count: subscriptionsPaidCount,
      subscriptions_pending_count: subscriptionsPendingCount,
      ads_collected_kes: adsCollectedKes,
      ads_paid_count: adsPaidCount,
      events_collected_kes: eventsCollectedKes,
      events_paid_count: eventsPaidCount,
      total_platform_collected_kes:
        subscriptionsCollectedKes + adsCollectedKes + eventsCollectedKes,
      mrr_estimate_kes: Math.round(mrrEstimateKes),
      arr_estimate_kes: Math.round(mrrEstimateKes * 12),
      discount_granted_kes: discountGrantedKes,
      by_channel: Array.from(channelMap.values()),
      by_tier: SUBSCRIPTION_TIER_ORDER.map((tid) => tierRevMap.get(tid)!),
      by_purpose: PLATFORM_PURPOSES.map((pid) => purposeMap.get(pid)!),
      by_month: byMonth,
    },
    cohorts: {
      total_businesses: vendorRows.length,
      free_businesses: freeBusinesses,
      paid_businesses: paidBusinesses,
      trial_businesses: trialBusinesses,
      grace_businesses: graceBusinesses,
      downgraded_businesses: downgradedBusinesses,
      comped_businesses: compedBusinesses,
      discounted_businesses: discountedBusinesses,
      exempt_accounts: exemptAccounts,
      near_cap_businesses: nearCapBusinesses,
      conversion_rate_pct: conversionRatePct,
      by_vertical: Array.from(verticalSummaryMap.values()),
    },
    vendors: vendorRows,
    subscription_payments: payments.slice(0, 300).map((p) => omitCallbackTokenHash(p)),
    overrides: opts.overrides,
    recent_mpesa_payments: [...opts.mpesaPayments].slice(0, 100).map((p) => omitCallbackTokenHash(p)),
    failed_stk_logs: mergedFailedStkLogs,
    admin_audit_logs: mergedAuditLogs,
    pricing: opts.pricing,
  };
}

