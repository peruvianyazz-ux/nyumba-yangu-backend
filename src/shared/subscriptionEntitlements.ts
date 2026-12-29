import { normalizeBusinessVerticalId } from './businessVerticals.ts';
import {
  DEFAULT_BUSINESS_TYPE_CONFIGS,
  DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL,
  SUBSCRIPTION_TIER_ORDER,
  normalizeSubscriptionTierId,
  resolveSubscriptionTierSpec,
} from './syncCore.ts';
import { isTestAccountUid } from './testAccounts.ts';
import type {
  BusinessEntitlementSummary,
  BusinessFeatureGates,
  DowngradeStage,
  EtimsBillingSource,
  PlatformPricingConfig,
  SubscriptionTierId,
  VendorStaffMember,
  VendorSubscriptionOverride,
} from './types.ts';

export const DAY_MS = 86_400_000;
export const TRIAL_DURATION_DAYS = 30;
export const DEFAULT_OFFLINE_GRACE_DAYS = 3;
export const DEFAULT_FREE_BASE_SKUS = 120;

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
  if (isTestAccountUid(user?.uid)) {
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
  const matrixFree = pricing?.business_type_configs?.[verticalId]?.free;
  const raw =
    (typeof matrixFree === 'number' ? matrixFree : undefined) ??
    (configuredMap && typeof configuredMap[verticalId] === 'number'
      ? configuredMap[verticalId]
      : undefined) ??
    DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL[verticalId] ??
    pricing?.subscription_tiers?.free?.max_skus ??
    DEFAULT_FREE_BASE_SKUS;
  return Number.isFinite(Number(raw)) && Number(raw) >= 5
    ? Math.round(Number(raw))
    : DEFAULT_FREE_BASE_SKUS;
}

export function resolveDynamicSkuLimit(
  businessType: string | null | undefined,
  tier: SubscriptionTierId,
  pricing?: PlatformPricingConfig | null
): number | null {
  const verticalId = normalizeBusinessVerticalId(businessType);
  const tierSpec = resolveSubscriptionTierSpec(tier, pricing);
  if (tier === 'free') {
    const baseFree = resolveFreeSkuLimitForVertical(verticalId, pricing);
    const freeTierConfiguredBase =
      pricing?.subscription_tiers?.free?.max_skus ?? DEFAULT_FREE_BASE_SKUS;
    const scaledFree =
      freeTierConfiguredBase !== null &&
      freeTierConfiguredBase > 0 &&
      freeTierConfiguredBase !== DEFAULT_FREE_BASE_SKUS
        ? Math.max(5, Math.round((baseFree * freeTierConfiguredBase) / DEFAULT_FREE_BASE_SKUS))
        : baseFree;
    return Math.min(scaledFree, tierSpec.max_skus ?? scaledFree);
  }
  const matrixVal = pricing?.business_type_configs?.[verticalId]?.[tier];
  if (matrixVal !== undefined) {
    return matrixVal === null ? null : Math.max(5, Math.round(matrixVal));
  }
  const defaultMatrixVal = DEFAULT_BUSINESS_TYPE_CONFIGS[verticalId]?.[tier];
  if (defaultMatrixVal !== undefined) {
    if (defaultMatrixVal === null) return null;
    if (tierSpec.max_skus === null) return null;
    return defaultMatrixVal;
  }
  return tierSpec.max_skus;
}

export function isOverrideActive(
  override: VendorSubscriptionOverride | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!override) return false;
  if (!override.expires_at) return Boolean(override.lifetime_founding);
  const expMs = Date.parse(override.expires_at);
  if (!Number.isFinite(expMs)) return Boolean(override.lifetime_founding);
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

export function resolveFeatureGatesForTier(
  effectiveTier: SubscriptionTierId,
  exempt: boolean,
  modularEtimsActive = false
): BusinessFeatureGates {
  if (exempt) {
    return {
      whatsapp_receipt_sharing: true,
      low_stock_alerts: true,
      shift_audit_logs: true,
      credit_ledger_mode: 'full',
      daraja_stk_push: true,
      batch_expiry_tracking: true,
      profit_analytics: true,
      purchase_orders: true,
      kra_etims: true,
      wholesale_tiered_pricing: true,
      multi_branch_transfers: true,
      erp_connectors: true,
      erp_tier_access: 'enterprise_actuarial',
      erp_csv_reconcile: true,
      erp_loan_dossier: true,
      erp_readonly_staff: true,
    };
  }
  const rank = tierRank(effectiveTier);
  const erpTierAccess: BusinessFeatureGates['erp_tier_access'] =
    rank >= tierRank('business')
      ? 'enterprise_actuarial'
      : rank >= tierRank('growth')
        ? 'growth_statements'
        : rank >= tierRank('starter')
          ? 'starter_taste'
          : 'preview';
  return {
    whatsapp_receipt_sharing: true,
    low_stock_alerts: rank >= tierRank('starter'),
    shift_audit_logs: rank >= tierRank('starter'),
    credit_ledger_mode: rank >= tierRank('starter') ? 'full' : 'read_only',
    daraja_stk_push: rank >= tierRank('growth'),
    batch_expiry_tracking: rank >= tierRank('growth'),
    profit_analytics: rank >= tierRank('growth'),
    purchase_orders: rank >= tierRank('growth'),
    kra_etims: rank >= tierRank('growth') || modularEtimsActive,
    wholesale_tiered_pricing: rank >= tierRank('business'),
    multi_branch_transfers: rank >= tierRank('business'),
    erp_connectors: rank >= tierRank('enterprise'),
    erp_tier_access: erpTierAccess,
    erp_csv_reconcile: rank >= tierRank('growth'),
    erp_loan_dossier: rank >= tierRank('business'),
    erp_readonly_staff: rank >= tierRank('business'),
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
  growthTrialStartedAt?: string | null;
  growthTrialEndsAt?: string | null;
  etimsEnabled?: boolean | number | null;
  etimsExpiresAt?: string | null;
  etimsSource?: EtimsBillingSource | string | null;
  etimsOverrideReason?: string | null;
  pricing?: PlatformPricingConfig | null;
  override?: VendorSubscriptionOverride | null;
  skuCount?: number;
  staff?: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active' | 'status'>>;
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
  const graceDaysConfigured = Math.max(
    0,
    Math.round(Number(specStored.offline_grace_days ?? DEFAULT_OFFLINE_GRACE_DAYS))
  );
  const graceMs = graceDaysConfigured * DAY_MS;

  const isWithinPaidWindow =
    storedTier !== 'free' && Number.isFinite(paidUntilMs) && paidUntilMs > nowMs;
  const isInGraceWindow =
    storedTier !== 'free' &&
    Number.isFinite(paidUntilMs) &&
    paidUntilMs <= nowMs &&
    paidUntilMs + graceMs > nowMs;
  const isPaidExpired =
    storedTier !== 'free' && Number.isFinite(paidUntilMs) && paidUntilMs + graceMs <= nowMs;
  const isPaidActive = isWithinPaidWindow || isInGraceWindow;

  const trialStartedStr = opts.growthTrialStartedAt || null;
  const trialEndsStr = opts.growthTrialEndsAt || null;
  const trialEndsMs = trialEndsStr ? Date.parse(trialEndsStr) : NaN;
  const hasTrial = Number.isFinite(trialEndsMs);
  const isTrialWithinWindow = hasTrial && trialEndsMs > nowMs;
  const isTrialInGrace =
    hasTrial && trialEndsMs <= nowMs && trialEndsMs + DEFAULT_OFFLINE_GRACE_DAYS * DAY_MS > nowMs;
  const isTrialExpired =
    hasTrial && trialEndsMs + DEFAULT_OFFLINE_GRACE_DAYS * DAY_MS <= nowMs;

  let effectiveTier: SubscriptionTierId = 'free';
  let comped = false;
  let onGrowthTrial = false;

  if (exemption.exempt) {
    effectiveTier = 'enterprise';
  } else {
    if (isPaidActive) {
      effectiveTier = storedTier;
    } else if (isTrialWithinWindow || isTrialInGrace) {
      onGrowthTrial = true;
      effectiveTier = maxSubscriptionTier(effectiveTier, 'growth');
    }
    if (activeOverride?.comp_free_tier) {
      const compTier = normalizeSubscriptionTierId(activeOverride.comp_free_tier);
      if (compTier !== 'free') {
        comped = true;
        onGrowthTrial = false;
        effectiveTier = maxSubscriptionTier(effectiveTier, compTier);
      }
    }
  }

  let downgradeStage: DowngradeStage = 'none';
  let graceEndsAt: string | null = null;
  let graceDaysRemaining = 0;
  let trialDaysRemaining = 0;

  if (isTrialWithinWindow) {
    trialDaysRemaining = Math.max(1, Math.ceil((trialEndsMs - nowMs) / DAY_MS));
  }

  if (!exemption.exempt && !comped) {
    if (isWithinPaidWindow) {
      const daysUntilExpiry = Math.ceil((paidUntilMs - nowMs) / DAY_MS);
      if (daysUntilExpiry <= 3) {
        downgradeStage = 'soft_warning';
      }
    } else if (isInGraceWindow) {
      downgradeStage = 'grace_period';
      const endMs = paidUntilMs + graceMs;
      graceEndsAt = new Date(endMs).toISOString();
      graceDaysRemaining = Math.max(1, Math.ceil((endMs - nowMs) / DAY_MS));
    } else if (isTrialWithinWindow) {
      const daysLeft = Math.ceil((trialEndsMs - nowMs) / DAY_MS);
      downgradeStage = daysLeft <= 3 ? 'soft_warning' : 'trial';
    } else if (isTrialInGrace) {
      downgradeStage = 'grace_period';
      const endMs = trialEndsMs + DEFAULT_OFFLINE_GRACE_DAYS * DAY_MS;
      graceEndsAt = new Date(endMs).toISOString();
      graceDaysRemaining = Math.max(1, Math.ceil((endMs - nowMs) / DAY_MS));
    } else if (isPaidExpired || (isTrialExpired && storedTier === 'free')) {
      downgradeStage = 'downgraded';
    }
  }

  const effectiveSpec = resolveSubscriptionTierSpec(effectiveTier, opts.pricing);
  const baseFreeSkuLimit = resolveFreeSkuLimitForVertical(businessType, opts.pricing);
  const maxSkus = exemption.exempt
    ? null
    : resolveDynamicSkuLimit(businessType, effectiveTier, opts.pricing);

  const maxTills = exemption.exempt ? null : effectiveSpec.max_tills;
  const maxUsers = exemption.exempt ? null : effectiveSpec.max_users;
  const maxManagers = exemption.exempt ? null : effectiveSpec.max_managers;
  const maxBranches = exemption.exempt ? null : effectiveSpec.max_branches;

  const skuCount = Math.max(0, Math.round(Number(opts.skuCount || 0)));
  const allStaff = opts.staff || [];
  const activeStaff = allStaff.filter((s) => s.active !== false);
  const pausedStaffCount = allStaff.filter(
    (s) => s.status === 'paused_by_downgrade' && s.active === false
  ).length;
  const activeManagerCount = activeStaff.filter((s) => s.role === 'manager').length;
  const activeCashierCount = activeStaff.filter((s) => s.role !== 'manager').length;

  const nearSkuCap =
    maxSkus !== null && maxSkus > 0 ? skuCount >= Math.ceil(maxSkus * 0.8) : false;
  const atSkuCap = maxSkus !== null && maxSkus > 0 ? skuCount >= maxSkus : false;

  const etimsExpStr = opts.etimsExpiresAt || null;
  const etimsExpMs = etimsExpStr ? Date.parse(etimsExpStr) : NaN;
  const rawEtimsFlag = Boolean(opts.etimsEnabled);
  const rawEtimsSource =
    opts.etimsSource === 'admin_override' || opts.etimsSource === 'addon_paid' || opts.etimsSource === 'tier_included'
      ? opts.etimsSource
      : 'disabled';
  const modularAddonValid =
    rawEtimsFlag &&
    (Number.isFinite(etimsExpMs)
      ? etimsExpMs > nowMs
      : rawEtimsSource === 'admin_override');
  const tierIncludesEtims = exemption.exempt || tierRank(effectiveTier) >= tierRank('growth');
  const resolvedEtimsEnabled = tierIncludesEtims || modularAddonValid;
  const resolvedEtimsSource: EtimsBillingSource = !resolvedEtimsEnabled
    ? 'disabled'
    : tierIncludesEtims
      ? (rawEtimsSource === 'admin_override' && modularAddonValid ? 'admin_override' : 'tier_included')
      : rawEtimsSource === 'admin_override'
        ? 'admin_override'
        : 'addon_paid';
  const resolvedEtimsExpiresAt =
    resolvedEtimsSource === 'tier_included'
      ? (paidUntilStr || trialEndsStr || null)
      : etimsExpStr;

  const featureGates = resolveFeatureGatesForTier(effectiveTier, exemption.exempt, modularAddonValid);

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
    on_growth_trial: onGrowthTrial,
    trial_started_at: trialStartedStr,
    trial_ends_at: trialEndsStr,
    trial_days_remaining: trialDaysRemaining,
    downgrade_stage: downgradeStage,
    grace_ends_at: graceEndsAt,
    grace_days_remaining: graceDaysRemaining,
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
    paused_staff_count: pausedStaffCount,
    near_sku_cap: nearSkuCap,
    at_sku_cap: atSkuCap,
    etims_enabled: resolvedEtimsEnabled,
    etims_expires_at: resolvedEtimsExpiresAt,
    etims_source: resolvedEtimsSource,
    etims_override_reason: resolvedEtimsSource === 'admin_override' ? (opts.etimsOverrideReason || null) : null,
    feature_gates: featureGates,
  };
}

/**
 * Computes non-destructive staff state changes when entitlements downgrade or recover.
 * - On downgrade: Owner accounts stay active; excess non-owner staff are paused with status='paused_by_downgrade'.
 * - On upgrade/renewal/comp: Staff previously paused by downgrade are automatically restored (up to new quotas).
 */
export function computeDowngradeStaffTransition<
  T extends Pick<VendorStaffMember, 'id' | 'role' | 'active' | 'status'>,
>(opts: {
  staff: T[];
  entitlements: BusinessEntitlementSummary;
}): { updated: T[]; pausedIds: string[]; restoredIds: string[] } {
  const { staff, entitlements } = opts;
  const pausedIds: string[] = [];
  const restoredIds: string[] = [];
  const next = staff.map((s) => ({ ...s }));

  if (entitlements.exempt) {
    for (const member of next) {
      if (member.status === 'paused_by_downgrade' && member.active === false) {
        member.active = true;
        member.status = 'active';
        restoredIds.push(member.id);
      }
    }
    return { updated: next, pausedIds, restoredIds };
  }

  const maxManagers = entitlements.max_managers;
  const maxUsers = entitlements.max_users;

  // 1. Restore any previously auto-paused staff that now fit within recovered quotas
  let currentActiveManagers = next.filter(
    (s) => s.active !== false && s.role === 'manager'
  ).length;
  let currentActiveNonManagers = next.filter(
    (s) => s.active !== false && s.role !== 'manager'
  ).length;

  for (const member of next) {
    if (member.status !== 'paused_by_downgrade' || member.active !== false) continue;
    if (member.role === 'manager') {
      if (maxManagers === null || currentActiveManagers < maxManagers) {
        member.active = true;
        member.status = 'active';
        currentActiveManagers += 1;
        restoredIds.push(member.id);
      }
    } else if (maxUsers === null || currentActiveNonManagers < maxUsers) {
      member.active = true;
      member.status = 'active';
      currentActiveNonManagers += 1;
      restoredIds.push(member.id);
    }
  }

  // 2. Enforce caps by pausing excess active non-owner staff when downgraded/exceeding quotas
  if (maxManagers !== null) {
    let seenManagers = 0;
    for (const member of next) {
      if (member.active === false || member.role !== 'manager') continue;
      seenManagers += 1;
      if (seenManagers > maxManagers) {
        member.active = false;
        member.status = 'paused_by_downgrade';
        pausedIds.push(member.id);
      }
    }
  }

  if (maxUsers !== null) {
    // Keep owners active first; single-user plans (maxUsers <= 1) allow owner-only so all cashiers pause cleanly
    let keptNonManagers = 0;
    for (const member of next) {
      if (member.active !== false && member.role === 'owner') {
        if (keptNonManagers < maxUsers) {
          keptNonManagers += 1;
        } else {
          member.active = false;
          member.status = 'paused_by_downgrade';
          pausedIds.push(member.id);
        }
      }
    }
    const allowCashiers = maxUsers > 1;
    for (const member of next) {
      if (member.active === false || (member.role !== 'cashier' && member.role !== 'accountant' && member.role !== 'auditor')) {
        continue;
      }
      if ((member.role === 'accountant' || member.role === 'auditor') && !entitlements.feature_gates.erp_readonly_staff) {
        member.active = false;
        member.status = 'paused_by_downgrade';
        pausedIds.push(member.id);
        continue;
      }
      if (allowCashiers && keptNonManagers < maxUsers) {
        keptNonManagers += 1;
      } else {
        member.active = false;
        member.status = 'paused_by_downgrade';
        pausedIds.push(member.id);
      }
    }
  } else if (!entitlements.feature_gates.erp_readonly_staff) {
    for (const member of next) {
      if (member.active !== false && (member.role === 'accountant' || member.role === 'auditor')) {
        member.active = false;
        member.status = 'paused_by_downgrade';
        pausedIds.push(member.id);
      }
    }
  }

  return { updated: next, pausedIds, restoredIds };
}

export function assertWithinSkuQuota(opts: {
  entitlements: BusinessEntitlementSummary;
  existingSkuIdsAfterDelete: Set<string>;
  incomingUpsertIds: string[];
  /** The catalogue size, when only some of the ids above are loaded. */
  existingCount?: number;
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
    return; // Updating or deleting existing SKUs is always permitted (non-destructive downgrade)
  }
  const projectedTotal = (opts.existingCount ?? existingSkuIdsAfterDelete.size) + newAdded;
  if (projectedTotal > entitlements.max_skus) {
    const planLabel =
      entitlements.effective_tier.charAt(0).toUpperCase() + entitlements.effective_tier.slice(1);
    throw new QuotaExceededError(
      `${planLabel} plan allows creating up to ${entitlements.max_skus} SKUs for ${entitlements.business_type} (projected ${projectedTotal}). Existing SKUs stay active & sellable; manage your plan on Maze Web to add new items.`,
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

  if (
    (nextMember.role === 'accountant' || nextMember.role === 'auditor') &&
    !entitlements.feature_gates?.erp_readonly_staff
  ) {
    throw new QuotaExceededError(
      `Read-only ${nextMember.role.toUpperCase()} ERP seats require the Business or Enterprise plan. Upgrade your plan on Maze Web.`,
      {
        limit_kind: 'readonly_erp_staff',
        limit: 0,
        projected: 1,
        effective_tier: entitlements.effective_tier,
      }
    );
  }

  // Non-manager staff (cashier, accountant, auditor, or owner PIN)
  if (entitlements.max_users !== null) {
    if (entitlements.max_users <= 1 && nextMember.role !== 'owner') {
      throw new QuotaExceededError(
        `Free plan is single-user (Owner only). Upgrade to Starter (500 KES/mo) for up to 3 concurrent tills and 5 staff logins.`,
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
      const tillsLabel = entitlements.max_tills !== null ? `${entitlements.max_tills} tills / ` : '';
      throw new QuotaExceededError(
        `${entitlements.effective_tier.toUpperCase()} plan allows up to ${tillsLabel}${entitlements.max_users} staff logins. Upgrade your plan on Maze Web.`,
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

