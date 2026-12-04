import { normalizeBusinessVerticalId } from './businessVerticals.ts';
import {
  DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL,
  SUBSCRIPTION_TIER_ORDER,
  normalizeSubscriptionTierId,
  resolveSubscriptionTierSpec,
} from './syncCore.ts';
import { isTestAccountUid, isTestAccountUsername } from './testAccounts.ts';
import type {
  BusinessEntitlementSummary,
  PlatformPricingConfig,
  SubscriptionTierId,
  VendorStaffMember,
  VendorSubscriptionOverride,
} from './types.ts';

const TIER_RANK: Record<SubscriptionTierId, number> = {
  free: 0,
  starter: 1,
  growth: 2,
  business: 3,
  enterprise: 4,
};

export function tierRank(tier: SubscriptionTierId): number {
  return TIER_RANK[tier] ?? 0;
}

export function maxSubscriptionTier(a: SubscriptionTierId, b: SubscriptionTierId): SubscriptionTierId {
  return tierRank(a) >= tierRank(b) ? a : b;
}

export function isSubscriptionExemptAccount(user: {
  uid?: string | null;
  username?: string | null;
  admin?: boolean | number | null;
}): { exempt: boolean; reason: 'admin' | 'dev_test_account' | null } {
  if (Boolean(user?.admin)) {
    return { exempt: true, reason: 'admin' };
  }
  if (isTestAccountUid(user?.uid) || isTestAccountUsername(user?.username)) {
    return { exempt: true, reason: 'dev_test_account' };
  }
  return { exempt: false, reason: null };
}

export function resolveFreeSkuLimitForVertical(
  businessType?: string | null,
  pricing?: PlatformPricingConfig | null
): number {
  const verticalId = normalizeBusinessVerticalId(businessType);
  const configuredMap = pricing?.free_sku_limits_by_vertical;
  const raw =
    (configuredMap && typeof configuredMap[verticalId] === 'number'
      ? configuredMap[verticalId]
      : undefined) ??
    DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL[verticalId] ??
    pricing?.subscription_tiers?.free?.max_skus ??
    300;
  return Number.isFinite(Number(raw)) && Number(raw) >= 5 ? Math.round(Number(raw)) : 300;
}

export function isOverrideActive(
  override: VendorSubscriptionOverride | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!override) return false;
  if (!override.expires_at) return true;
  const expMs = Date.parse(override.expires_at);
  if (!Number.isFinite(expMs)) return true;
  return expMs > nowMs;
}

export function applySubscriptionDiscount(
  baseAmountKes: number,
  discountPct: number | undefined | null
): { base_amount_kes: number; discount_pct: number; discount_kes: number; final_amount_kes: number } {
  const base = Math.max(0, Math.round(Number(baseAmountKes || 0)));
  const pct = Math.max(0, Math.min(100, Math.round(Number(discountPct || 0))));
  const discountKes = Math.round((base * pct) / 100);
  return {
    base_amount_kes: base,
    discount_pct: pct,
    discount_kes: discountKes,
    final_amount_kes: Math.max(0, base - discountKes),
  };
}

export function resolveEffectiveBusinessEntitlements(opts: {
  uid: string;
  username?: string | null;
  admin?: boolean | number | null;
  businessType?: string | null;
  storedTier?: unknown;
  billing?: 'monthly' | 'annual' | string | null;
  paidUntil?: string | null;
  pricing?: PlatformPricingConfig | null;
  override?: VendorSubscriptionOverride | null;
  skuCount?: number;
  staff?: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active'>>;
  nowMs?: number;
}): BusinessEntitlementSummary {
  const nowMs = opts.nowMs ?? Date.now();
  const businessType = normalizeBusinessVerticalId(opts.businessType);
  const storedTier = normalizeSubscriptionTierId(opts.storedTier);
  const billing: 'monthly' | 'annual' = opts.billing === 'annual' ? 'annual' : 'monthly';
  const exemption = isSubscriptionExemptAccount({
    uid: opts.uid,
    username: opts.username,
    admin: opts.admin,
  });

  const activeOverride = isOverrideActive(opts.override, nowMs) ? opts.override! : null;
  const discountPct = activeOverride
    ? Math.max(0, Math.min(100, Math.round(Number(activeOverride.discount_pct || 0))))
    : 0;

  const paidUntilStr = opts.paidUntil || null;
  const paidUntilMs = paidUntilStr ? Date.parse(paidUntilStr) : NaN;
  const specStored = resolveSubscriptionTierSpec(storedTier, opts.pricing);
  const graceMs = Math.max(0, Number(specStored.offline_grace_days ?? 5)) * 86_400_000;
  const isPaidActive =
    storedTier !== 'free' && Number.isFinite(paidUntilMs) && paidUntilMs + graceMs > nowMs;

  let effectiveTier: SubscriptionTierId = 'free';
  let comped = false;
  if (exemption.exempt) {
    effectiveTier = 'enterprise';
  } else {
    if (isPaidActive) {
      effectiveTier = storedTier;
    }
    if (activeOverride?.comp_free_tier) {
      const compTier = normalizeSubscriptionTierId(activeOverride.comp_free_tier);
      if (compTier !== 'free') {
        comped = true;
        effectiveTier = maxSubscriptionTier(effectiveTier, compTier);
      }
    }
  }

  const effectiveSpec = resolveSubscriptionTierSpec(effectiveTier, opts.pricing);
  const baseFreeSkuLimit = resolveFreeSkuLimitForVertical(businessType, opts.pricing);
  const freeTierConfiguredBase = opts.pricing?.subscription_tiers?.free?.max_skus ?? 300;
  // Scale dynamic vertical cap relative to the admin's configured Free base SKU limit (default 300)
  const scaledFreeSkuLimit =
    freeTierConfiguredBase !== null && freeTierConfiguredBase > 0 && freeTierConfiguredBase !== 300
      ? Math.max(5, Math.round((baseFreeSkuLimit * freeTierConfiguredBase) / 300))
      : baseFreeSkuLimit;

  const maxSkus = exemption.exempt
    ? null
    : effectiveTier === 'free'
      ? Math.min(scaledFreeSkuLimit, effectiveSpec.max_skus ?? scaledFreeSkuLimit)
      : effectiveSpec.max_skus;

  const maxTills = exemption.exempt ? null : effectiveSpec.max_tills;
  const maxUsers = exemption.exempt ? null : effectiveSpec.max_users;
  const maxManagers = exemption.exempt ? null : effectiveSpec.max_managers;
  const maxBranches = exemption.exempt ? null : effectiveSpec.max_branches;

  const skuCount = Math.max(0, Math.round(Number(opts.skuCount || 0)));
  const activeStaff = (opts.staff || []).filter((s) => s.active !== false);
  const activeManagerCount = activeStaff.filter((s) => s.role === 'manager').length;
  const activeCashierCount = activeStaff.filter((s) => s.role !== 'manager').length;

  const nearSkuCap =
    maxSkus !== null && maxSkus > 0 ? skuCount >= Math.ceil(maxSkus * 0.8) : false;
  const atSkuCap = maxSkus !== null && maxSkus > 0 ? skuCount >= maxSkus : false;

  return {
    uid: opts.uid,
    business_type: businessType,
    exempt: exemption.exempt,
    exempt_reason: exemption.reason,
    comped,
    comp_expires_at: comped ? activeOverride?.expires_at || null : null,
    comp_reason: comped || discountPct > 0 ? activeOverride?.reason || null : null,
    discount_pct: discountPct,
    stored_tier: storedTier,
    effective_tier: effectiveTier,
    billing,
    paid_until: paidUntilStr,
    is_paid_active: isPaidActive,
    max_skus: maxSkus,
    base_free_sku_limit: maxSkus !== null && effectiveTier === 'free' ? maxSkus : baseFreeSkuLimit,
    max_tills: maxTills,
    max_users: maxUsers,
    max_managers: maxManagers,
    max_branches: maxBranches,
    sku_count: skuCount,
    active_staff_count: activeStaff.length,
    active_cashier_count: activeCashierCount,
    active_manager_count: activeManagerCount,
    near_sku_cap: nearSkuCap,
    at_sku_cap: atSkuCap,
  };
}

export function assertWithinSkuQuota(opts: {
  entitlements: BusinessEntitlementSummary;
  existingSkuIdsAfterDelete: Set<string>;
  incomingUpsertIds: string[];
}): void {
  const { entitlements, existingSkuIdsAfterDelete, incomingUpsertIds } = opts;
  if (entitlements.exempt || entitlements.max_skus === null) return;
  let newAdded = 0;
  const seenNew = new Set<string>();
  for (const id of incomingUpsertIds) {
    if (!existingSkuIdsAfterDelete.has(id) && !seenNew.has(id)) {
      seenNew.add(id);
      newAdded += 1;
    }
  }
  if (newAdded === 0) {
    return; // Updating or deleting existing SKUs is always permitted
  }
  const projectedTotal = existingSkuIdsAfterDelete.size + newAdded;
  if (projectedTotal > entitlements.max_skus) {
    const planLabel = entitlements.effective_tier.charAt(0).toUpperCase() + entitlements.effective_tier.slice(1);
    throw new QuotaExceededError(
      `${planLabel} plan allows up to ${entitlements.max_skus} SKUs for ${entitlements.business_type} (projected ${projectedTotal}). Upgrade your plan on Maze Web to add more items.`,
      {
        limit_kind: 'skus',
        limit: entitlements.max_skus,
        projected: projectedTotal,
        effective_tier: entitlements.effective_tier,
        business_type: entitlements.business_type,
      }
    );
  }
}

export function assertWithinStaffQuota(opts: {
  entitlements: BusinessEntitlementSummary;
  existingStaff: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active'>>;
  nextMember: Pick<VendorStaffMember, 'id' | 'role' | 'active'>;
}): void {
  const { entitlements, existingStaff, nextMember } = opts;
  if (entitlements.exempt) return;
  if (nextMember.active === false) return; // Deactivating a member is always allowed

  const remaining = existingStaff.filter((s) => s.id !== nextMember.id && s.active !== false);

  if (nextMember.role === 'manager') {
    if (entitlements.max_managers !== null) {
      const managersCount = remaining.filter((s) => s.role === 'manager').length + 1;
      if (managersCount > entitlements.max_managers) {
        throw new QuotaExceededError(
          entitlements.max_managers === 0
            ? `Managers are not included on the ${entitlements.effective_tier.toUpperCase()} plan. Upgrade to Growth or Business on Maze Web.`
            : `${entitlements.effective_tier.toUpperCase()} plan allows up to ${entitlements.max_managers} manager(s). Upgrade your plan on Maze Web.`,
          {
            limit_kind: 'managers',
            limit: entitlements.max_managers,
            projected: managersCount,
            effective_tier: entitlements.effective_tier,
          }
        );
      }
    }
    return;
  }

  // Non-manager staff (cashier or owner PIN)
  if (entitlements.max_users !== null) {
    if (entitlements.max_users <= 1 && nextMember.role !== 'owner') {
      throw new QuotaExceededError(
        `Free plan is single-user (Owner only). Upgrade to Starter (500 KES/mo) for up to 3 tills and 3 users.`,
        {
          limit_kind: 'users',
          limit: entitlements.max_users,
          projected: 2,
          effective_tier: entitlements.effective_tier,
        }
      );
    }
    const nonManagerCount = remaining.filter((s) => s.role !== 'manager').length + 1;
    if (nonManagerCount > entitlements.max_users) {
      throw new QuotaExceededError(
        `${entitlements.effective_tier.toUpperCase()} plan allows up to ${entitlements.max_users} POS users/tills. Upgrade your plan on Maze Web.`,
        {
          limit_kind: 'users',
          limit: entitlements.max_users,
          projected: nonManagerCount,
          effective_tier: entitlements.effective_tier,
        }
      );
    }
  }
}

export class QuotaExceededError extends Error {
  readonly status = 402;
  readonly code = 'quota_exceeded';
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'QuotaExceededError';
    this.details = details;
  }
}

export function listAllSubscriptionTiersInOrder(): SubscriptionTierId[] {
  return [...SUBSCRIPTION_TIER_ORDER];
}
