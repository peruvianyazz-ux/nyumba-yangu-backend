import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { normalizeBusinessVerticalId } from '../businessVerticals.ts';
import {
  DAY_MS,
  DEFAULT_FREE_BASE_SKUS,
  DEFAULT_OFFLINE_GRACE_DAYS,
  isOverrideActive,
  isSubscriptionExemptAccount,
} from '../subscriptionEntitlements.ts';
import { normalizeSubscriptionTierId } from '../syncCore.ts';
import type {
  BusinessFeatureGates,
  DowngradeStage,
  EtimsBillingSource,
  SubscriptionTierId,
} from '../types.ts';
import type {
  ActiveAddonSummary,
  AddonGrantSpec,
  BillingCycle,
  BusinessSubscriptionAddonRow,
  BusinessSubscriptionRow,
  EntitlementEvaluationInput,
  EntitlementMetricKey,
  EvaluatedBusinessEntitlements,
  EvaluatedPlanCatalogItem,
  PlanEntitlementRow,
  PlanVerticalSkuCapRow,
  ProrationBreakdown,
  QuoteLineItem,
  ResolvedTaxPolicy,
  SubscriptionAddonRow,
  SubscriptionBillingRuleRow,
  SubscriptionDiscountRow,
  SubscriptionInvoiceRow,
  SubscriptionInvoiceType,
  SubscriptionLifecycleStatus,
  SubscriptionPlanRow,
  SubscriptionQuoteResult,
  TaxRateRuleRow,
} from './types.ts';

export class EntitlementError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'EntitlementError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isRowActiveFlag(val: number | boolean | null | undefined): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'boolean') return val;
  return Number(val) !== 0;
}

function isEffectiveOnDate(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  const from = String(effectiveFrom || '').slice(0, 10);
  const to = effectiveTo ? String(effectiveTo).slice(0, 10) : null;
  if (from && from > asOfDate) return false;
  if (to && to < asOfDate) return false;
  return true;
}

export function isoDateFromMs(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function resolveEffectivePlan(
  plans: readonly SubscriptionPlanRow[],
  planCode: string,
  asOfDate = isoDateFromMs()
): SubscriptionPlanRow | null {
  const cleanCode = String(planCode || '').trim().toLowerCase();
  if (!cleanCode) return null;
  const matching = plans.filter(
    (p) =>
      p.plan_code.toLowerCase() === cleanCode &&
      isRowActiveFlag(p.active) &&
      isEffectiveOnDate(p.effective_from, p.effective_to, asOfDate)
  );
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0];
}

export function listEffectivePlans(
  plans: readonly SubscriptionPlanRow[],
  asOfDate = isoDateFromMs()
): SubscriptionPlanRow[] {
  const codes = new Set<string>();
  for (const p of plans) {
    if (isRowActiveFlag(p.active)) {
      codes.add(p.plan_code.toLowerCase());
    }
  }
  const out: SubscriptionPlanRow[] = [];
  for (const code of codes) {
    const eff = resolveEffectivePlan(plans, code, asOfDate);
    if (eff) out.push(eff);
  }
  out.sort((a, b) => Number(a.tier_rank) - Number(b.tier_rank) || a.plan_code.localeCompare(b.plan_code));
  return out;
}

export function resolveEffectivePlanEntitlements(
  rows: readonly PlanEntitlementRow[],
  planCode: string,
  asOfDate = isoDateFromMs()
): Map<string, PlanEntitlementRow> {
  const cleanCode = String(planCode || '').trim().toLowerCase();
  const grouped = new Map<string, PlanEntitlementRow[]>();
  for (const r of rows) {
    if (r.plan_code.toLowerCase() !== cleanCode) continue;
    if (!isRowActiveFlag(r.active)) continue;
    if (!isEffectiveOnDate(r.effective_from, r.effective_to, asOfDate)) continue;
    const arr = grouped.get(r.entitlement_key) || [];
    arr.push(r);
    grouped.set(r.entitlement_key, arr);
  }
  const result = new Map<string, PlanEntitlementRow>();
  for (const [key, list] of grouped.entries()) {
    list.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    result.set(key, list[0]);
  }
  return result;
}

export function resolveEffectiveVerticalSkuCap(
  rows: readonly PlanVerticalSkuCapRow[],
  planCode: string,
  businessType: string | null | undefined,
  asOfDate = isoDateFromMs()
): { found: boolean; max_skus: number | null } {
  const cleanPlan = String(planCode || '').trim().toLowerCase();
  const vertical = normalizeBusinessVerticalId(businessType);
  const matching = rows.filter(
    (r) =>
      r.plan_code.toLowerCase() === cleanPlan &&
      (r.business_type === vertical || normalizeBusinessVerticalId(r.business_type) === vertical) &&
      isRowActiveFlag(r.active) &&
      isEffectiveOnDate(r.effective_from, r.effective_to, asOfDate)
  );
  if (matching.length === 0) return { found: false, max_skus: null };
  matching.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const val = matching[0].max_skus;
  return {
    found: true,
    max_skus: val === null || val === undefined ? null : Math.max(0, Math.trunc(Number(val))),
  };
}

export function resolveEffectiveAddon(
  addons: readonly SubscriptionAddonRow[],
  addonCode: string,
  asOfDate = isoDateFromMs()
): SubscriptionAddonRow | null {
  const cleanCode = String(addonCode || '').trim().toLowerCase();
  if (!cleanCode) return null;
  const matching = addons.filter(
    (a) =>
      a.addon_code.toLowerCase() === cleanCode &&
      isRowActiveFlag(a.active) &&
      isEffectiveOnDate(a.effective_from, a.effective_to, asOfDate)
  );
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0];
}

export function listEffectiveAddons(
  addons: readonly SubscriptionAddonRow[],
  asOfDate = isoDateFromMs()
): SubscriptionAddonRow[] {
  const codes = new Set<string>();
  for (const a of addons) {
    if (isRowActiveFlag(a.active)) {
      codes.add(a.addon_code.toLowerCase());
    }
  }
  const out: SubscriptionAddonRow[] = [];
  for (const code of codes) {
    const eff = resolveEffectiveAddon(addons, code, asOfDate);
    if (eff) out.push(eff);
  }
  out.sort((a, b) => a.addon_code.localeCompare(b.addon_code));
  return out;
}

export function parseAddonGrants(grantsJson: string | null | undefined): AddonGrantSpec {
  if (!grantsJson) return {};
  try {
    const parsed = JSON.parse(grantsJson) as AddonGrantSpec;
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Ignore invalid JSON
  }
  return {};
}

export function resolveEffectiveBillingRule(
  rules: readonly SubscriptionBillingRuleRow[],
  ruleKey: SubscriptionBillingRuleRow['rule_key'],
  asOfDate = isoDateFromMs()
): SubscriptionBillingRuleRow | null {
  const matching = rules.filter(
    (r) =>
      r.rule_key === ruleKey &&
      isRowActiveFlag(r.active) &&
      isEffectiveOnDate(r.effective_from, r.effective_to, asOfDate)
  );
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0];
}

export function resolveEffectiveTaxPolicy(opts: {
  billingRules: readonly SubscriptionBillingRuleRow[];
  taxRateRules: readonly TaxRateRuleRow[];
  asOfDate?: string;
}): ResolvedTaxPolicy {
  const asOfDate = opts.asOfDate || isoDateFromMs();
  const flagRule = resolveEffectiveBillingRule(
    opts.billingRules,
    'SUBSCRIPTION_TAX_APPLICABLE_FLAG',
    asOfDate
  );
  const codeRule = resolveEffectiveBillingRule(
    opts.billingRules,
    'SUBSCRIPTION_TAX_TY_CD',
    asOfDate
  );
  const applicable = Boolean(flagRule && Number(flagRule.value_int || 0) === 1);
  const taxTyCd = (codeRule?.value_text || 'B').trim().toUpperCase() || 'B';

  if (!applicable) {
    return {
      applicable: false,
      tax_ty_cd: taxTyCd,
      rate_bps: 0,
      tax_rule_id: null,
      verification_status: flagRule?.verification_status || 'NEEDS_VERIFICATION',
    };
  }

  const matchingTax = opts.taxRateRules.filter(
    (t) =>
      t.tax_ty_cd.toUpperCase() === taxTyCd &&
      isEffectiveOnDate(t.effective_from, t.effective_to, asOfDate)
  );
  if (matchingTax.length === 0) {
    return {
      applicable: false,
      tax_ty_cd: taxTyCd,
      rate_bps: 0,
      tax_rule_id: null,
      verification_status: 'NEEDS_VERIFICATION',
    };
  }
  matchingTax.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const best = matchingTax[0];
  return {
    applicable: true,
    tax_ty_cd: best.tax_ty_cd,
    rate_bps: Math.max(0, Math.trunc(Number(best.rate_bps || 0))),
    tax_rule_id: best.id,
    verification_status: best.verification_status,
  };
}

function getBooleanEntitlement(
  map: Map<string, PlanEntitlementRow>,
  key: string,
  fallback = false
): boolean {
  const row = map.get(key);
  if (!row) return fallback;
  if (row.value_type === 'boolean') return Number(row.bool_value || 0) === 1;
  if (row.text_value === 'true' || row.text_value === '1') return true;
  if (row.text_value === 'false' || row.text_value === '0') return false;
  return fallback;
}

function getLimitEntitlement(
  map: Map<string, PlanEntitlementRow>,
  key: string,
  fallback: number | null
): number | null {
  const row = map.get(key);
  if (!row) return fallback;
  if (row.limit_value === null || row.limit_value === undefined) return null;
  return Math.max(0, Math.trunc(Number(row.limit_value)));
}

function getStringEntitlement(
  map: Map<string, PlanEntitlementRow>,
  key: string,
  fallback: string
): string {
  const row = map.get(key);
  if (!row || !row.text_value) return fallback;
  return row.text_value;
}

function extractGatesAndModulesFromMap(
  entMap: Map<string, PlanEntitlementRow>,
  opts: { exempt: boolean; addonFlags: Record<string, boolean | string>; addonModules: Set<string>; suspended: boolean }
): {
  feature_gates: BusinessFeatureGates;
  modules: Record<string, boolean>;
  flat_map: Record<string, boolean | number | string | null>;
} {
  if (opts.exempt) {
    const feature_gates: BusinessFeatureGates = {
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
    const modules: Record<string, boolean> = {
      pos: true,
      accounting: true,
      etims: true,
      inventory_science: true,
      warehouse: true,
      procurement: true,
      crm_loyalty: true,
      payroll_hr: true,
      manufacturing_bom: true,
      analytics_forecast: true,
      simulation_lab: true,
      api_webhooks: true,
      erp_connectors: true,
      wholesale: true,
    };
    const flat_map: Record<string, boolean | number | string | null> = {};
    for (const [k, v] of Object.entries(modules)) {
      flat_map[`module.${k}`] = v;
    }
    return { feature_gates, modules, flat_map };
  }

  const readBool = (key: string, fallback = false): boolean => {
    if (opts.suspended) return false;
    if (typeof opts.addonFlags[key] === 'boolean') return Boolean(opts.addonFlags[key]);
    return getBooleanEntitlement(entMap, key, fallback);
  };

  const readStr = (key: string, fallback: string): string => {
    if (opts.suspended) return fallback;
    if (typeof opts.addonFlags[key] === 'string') return String(opts.addonFlags[key]);
    return getStringEntitlement(entMap, key, fallback);
  };

  const creditRaw = readStr('gate.credit_ledger_mode', 'read_only');
  const erpAccessRaw = readStr('gate.erp_tier_access', 'preview');
  const erpAccess: BusinessFeatureGates['erp_tier_access'] =
    erpAccessRaw === 'enterprise_actuarial' ||
    erpAccessRaw === 'growth_statements' ||
    erpAccessRaw === 'starter_taste'
      ? erpAccessRaw
      : 'preview';

  const kraEtims = readBool('gate.kra_etims', false) || (!opts.suspended && opts.addonModules.has('etims'));

  const feature_gates: BusinessFeatureGates = {
    whatsapp_receipt_sharing: readBool('gate.whatsapp_receipt_sharing', true),
    low_stock_alerts: readBool('gate.low_stock_alerts', false),
    shift_audit_logs: readBool('gate.shift_audit_logs', false),
    credit_ledger_mode: !opts.suspended && creditRaw === 'full' ? 'full' : 'read_only',
    daraja_stk_push: readBool('gate.daraja_stk_push', false),
    batch_expiry_tracking: readBool('gate.batch_expiry_tracking', false),
    profit_analytics: readBool('gate.profit_analytics', false),
    purchase_orders: readBool('gate.purchase_orders', false),
    kra_etims: kraEtims,
    wholesale_tiered_pricing: readBool('gate.wholesale_tiered_pricing', false),
    multi_branch_transfers: readBool('gate.multi_branch_transfers', false),
    erp_connectors: readBool('gate.erp_connectors', false),
    erp_tier_access: erpAccess,
    erp_csv_reconcile: readBool('gate.erp_csv_reconcile', false),
    erp_loan_dossier: readBool('gate.erp_loan_dossier', false),
    erp_readonly_staff: readBool('gate.erp_readonly_staff', false),
  };

  const modules: Record<string, boolean> = {
    pos: !opts.suspended && readBool('module.pos', true),
    accounting:
      !opts.suspended &&
      (readBool('module.accounting', false) ||
        feature_gates.erp_tier_access === 'growth_statements' ||
        feature_gates.erp_tier_access === 'enterprise_actuarial'),
    etims: kraEtims,
    inventory_science: readBool('module.inventory_science', false),
    warehouse: readBool('module.warehouse', false),
    procurement: readBool('module.procurement', false),
    crm_loyalty: readBool('module.crm_loyalty', false),
    payroll_hr: readBool('module.payroll_hr', false) || (!opts.suspended && opts.addonModules.has('payroll_hr')),
    manufacturing_bom:
      readBool('module.manufacturing_bom', false) || (!opts.suspended && opts.addonModules.has('manufacturing_bom')),
    analytics_forecast: readBool('module.analytics_forecast', false),
    simulation_lab: readBool('module.simulation_lab', false),
    api_webhooks: readBool('module.api_webhooks', false) || (!opts.suspended && opts.addonModules.has('api_webhooks')),
    erp_connectors: feature_gates.erp_connectors,
    wholesale: feature_gates.wholesale_tiered_pricing || (!opts.suspended && opts.addonModules.has('wholesale')),
  };

  for (const modName of opts.addonModules) {
    if (!opts.suspended && modName) {
      modules[modName] = true;
    }
  }

  const flat_map: Record<string, boolean | number | string | null> = {};
  for (const [key, row] of entMap.entries()) {
    if (row.value_type === 'boolean') {
      flat_map[key] = opts.suspended ? false : Number(row.bool_value || 0) === 1;
    } else if (row.value_type === 'limit') {
      flat_map[key] = row.limit_value === null ? null : Math.trunc(Number(row.limit_value));
    } else {
      flat_map[key] = row.text_value;
    }
  }
  for (const [fk, fv] of Object.entries(opts.addonFlags)) {
    if (!opts.suspended) flat_map[fk] = fv;
  }
  for (const [mk, mv] of Object.entries(modules)) {
    flat_map[`module.${mk}`] = mv;
  }

  return { feature_gates, modules, flat_map };
}

export function buildPlanCatalogItems(opts: {
  plans: readonly SubscriptionPlanRow[];
  planEntitlements: readonly PlanEntitlementRow[];
  verticalCaps: readonly PlanVerticalSkuCapRow[];
  businessType?: string | null;
  asOfDate?: string;
}): EvaluatedPlanCatalogItem[] {
  const asOfDate = opts.asOfDate || isoDateFromMs();
  const effectivePlans = listEffectivePlans(opts.plans, asOfDate);
  const vertical = normalizeBusinessVerticalId(opts.businessType);

  return effectivePlans.map((plan) => {
    const entMap = resolveEffectivePlanEntitlements(opts.planEntitlements, plan.plan_code, asOfDate);
    const vertCap = resolveEffectiveVerticalSkuCap(opts.verticalCaps, plan.plan_code, vertical, asOfDate);
    const defaultMaxSkus = getLimitEntitlement(entMap, 'max_skus', null);
    const resolvedMaxSkus = vertCap.found ? vertCap.max_skus : defaultMaxSkus;
    const { feature_gates, modules } = extractGatesAndModulesFromMap(entMap, {
      exempt: false,
      addonFlags: {},
      addonModules: new Set<string>(),
      suspended: false,
    });

    return {
      plan_code: plan.plan_code,
      label: plan.label,
      tagline: plan.tagline || '',
      tier_rank: Number(plan.tier_rank || 0),
      billing_currency: plan.billing_currency || 'KES',
      monthly_price_minor: Math.max(0, Math.trunc(Number(plan.monthly_price_minor || 0))),
      annual_price_minor: Math.max(0, Math.trunc(Number(plan.annual_price_minor || 0))),
      per_branch_monthly_minor: Math.max(0, Math.trunc(Number(plan.per_branch_monthly_minor || 0))),
      per_branch_annual_minor: Math.max(0, Math.trunc(Number(plan.per_branch_annual_minor || 0))),
      per_terminal_monthly_minor: Math.max(0, Math.trunc(Number(plan.per_terminal_monthly_minor || 0))),
      per_terminal_annual_minor: Math.max(0, Math.trunc(Number(plan.per_terminal_annual_minor || 0))),
      per_employee_monthly_minor: Math.max(0, Math.trunc(Number(plan.per_employee_monthly_minor || 0))),
      per_employee_annual_minor: Math.max(0, Math.trunc(Number(plan.per_employee_annual_minor || 0))),
      trial_days: Math.max(0, Math.trunc(Number(plan.trial_days || 30))),
      grace_days: Math.max(0, Math.trunc(Number(plan.grace_days || 3))),
      offline_grace_days: Math.max(0, Math.trunc(Number(plan.offline_grace_days || 3))),
      sync_interval_min: Math.max(1, Math.trunc(Number(plan.sync_interval_min || 60))),
      is_public: isRowActiveFlag(plan.is_public),
      effective_from: plan.effective_from,
      effective_to: plan.effective_to || null,
      verification_status: plan.verification_status,
      allowances: {
        max_skus: resolvedMaxSkus,
        included_branches: getLimitEntitlement(entMap, 'included_branches', 1),
        max_branches: getLimitEntitlement(entMap, 'max_branches', 1),
        included_terminals: getLimitEntitlement(entMap, 'included_terminals', 1),
        max_terminals: getLimitEntitlement(entMap, 'max_terminals', 1),
        included_employees: getLimitEntitlement(entMap, 'included_employees', 1),
        max_employees: getLimitEntitlement(entMap, 'max_employees', 1),
        max_managers: getLimitEntitlement(entMap, 'max_managers', 0),
        storage_bytes: getLimitEntitlement(entMap, 'storage_bytes', 26_214_400),
        max_file_bytes: getLimitEntitlement(entMap, 'max_file_bytes', 2_097_152),
      },
      feature_gates,
      modules,
    };
  });
}

function coerceLegacyTierId(planCode: string): SubscriptionTierId {
  return normalizeSubscriptionTierId(planCode);
}

export function evaluateBusinessEntitlementsPure(
  input: EntitlementEvaluationInput
): EvaluatedBusinessEntitlements {
  const nowMs = input.nowMs ?? Date.now();
  const asOfDate = isoDateFromMs(nowMs);
  const businessType = normalizeBusinessVerticalId(input.businessType);
  const exemption = isSubscriptionExemptAccount({
    uid: input.businessId,
    username: input.username,
    admin: input.admin,
  });

  const sub = input.subscription;
  const storedPlanCode = String(
    sub?.plan_code || normalizeSubscriptionTierId(input.legacyTier) || 'free'
  )
    .trim()
    .toLowerCase();
  const billingCycle: BillingCycle =
    (sub?.billing_cycle || input.legacyBilling) === 'annual' ? 'annual' : 'monthly';

  const storedPlan =
    resolveEffectivePlan(input.plans, storedPlanCode, asOfDate) ||
    resolveEffectivePlan(input.plans, 'free', asOfDate);
  const freePlan = resolveEffectivePlan(input.plans, 'free', asOfDate);
  const enterprisePlan = resolveEffectivePlan(input.plans, 'enterprise', asOfDate);

  const graceRule = resolveEffectiveBillingRule(input.billingRules, 'DEFAULT_GRACE_DAYS', asOfDate);
  const autoSuspendRule = resolveEffectiveBillingRule(
    input.billingRules,
    'AUTO_SUSPEND_AFTER_GRACE_FLAG',
    asOfDate
  );
  const defaultGraceDays = Math.max(
    0,
    Math.trunc(Number(storedPlan?.grace_days ?? graceRule?.value_int ?? DEFAULT_OFFLINE_GRACE_DAYS))
  );
  const autoSuspendAfterGrace = Boolean(autoSuspendRule && Number(autoSuspendRule.value_int || 0) === 1);

  const activeOverride = isOverrideActive(input.override, nowMs) ? input.override! : null;
  const overrideDiscountPct = activeOverride
    ? Math.max(0, Math.min(100, Math.round(Number(activeOverride.discount_pct || 0))))
    : 0;

  const paidUntilStr = sub?.current_period_end || input.legacyPaidUntil || null;
  const paidUntilMs = paidUntilStr ? Date.parse(paidUntilStr) : NaN;
  const trialStartedStr = sub?.trial_started_at || input.legacyTrialStartedAt || null;
  const trialEndsStr = sub?.trial_ends_at || input.legacyTrialEndsAt || null;
  const trialEndsMs = trialEndsStr ? Date.parse(trialEndsStr) : NaN;
  const trialPlanCode = String(sub?.trial_plan_code || 'growth').trim().toLowerCase();

  const graceDaysEffective = Math.max(0, Math.trunc(Number(storedPlan?.grace_days ?? defaultGraceDays)));
  const graceMs = graceDaysEffective * DAY_MS;

  const isExplicitSuspended = !exemption.exempt && sub?.status === 'SUSPENDED';
  const isExplicitCancelledImmediate =
    !exemption.exempt &&
    sub?.status === 'CANCELLED' &&
    !Boolean(sub.cancel_at_period_end) &&
    (!Number.isFinite(paidUntilMs) || paidUntilMs <= nowMs);

  const isPaidWindowValid =
    storedPlanCode !== 'free' &&
    !isExplicitSuspended &&
    !isExplicitCancelledImmediate &&
    Number.isFinite(paidUntilMs) &&
    paidUntilMs > nowMs;

  const explicitGraceEndsMs = sub?.grace_ends_at ? Date.parse(sub.grace_ends_at) : NaN;
  const computedGraceEndsMs = Number.isFinite(explicitGraceEndsMs)
    ? explicitGraceEndsMs
    : Number.isFinite(paidUntilMs)
      ? paidUntilMs + graceMs
      : NaN;

  const isInPaidGrace =
    storedPlanCode !== 'free' &&
    !isExplicitSuspended &&
    !isExplicitCancelledImmediate &&
    Number.isFinite(paidUntilMs) &&
    paidUntilMs <= nowMs &&
    Number.isFinite(computedGraceEndsMs) &&
    computedGraceEndsMs > nowMs;

  const isPaidExpired =
    storedPlanCode !== 'free' &&
    Number.isFinite(paidUntilMs) &&
    (!Number.isFinite(computedGraceEndsMs) || computedGraceEndsMs <= nowMs);

  const trialBlockedBySubState =
    Boolean(sub) &&
    sub!.status !== 'TRIAL' &&
    sub!.status !== 'GRACE_PERIOD' &&
    sub!.status !== 'PAST_DUE';
  const hasTrial = Number.isFinite(trialEndsMs) && !trialBlockedBySubState;
  const isTrialWindow = hasTrial && trialEndsMs > nowMs && !isExplicitSuspended;
  const isTrialGrace =
    hasTrial &&
    trialEndsMs <= nowMs &&
    trialEndsMs + defaultGraceDays * DAY_MS > nowMs &&
    !isExplicitSuspended;
  const isTrialExpired = hasTrial && trialEndsMs + defaultGraceDays * DAY_MS <= nowMs;

  let effectivePlanCode = 'free';
  let lifecycleStatus: SubscriptionLifecycleStatus = 'ACTIVE';
  let downgradeStage: DowngradeStage = 'none';
  let onTrial = false;
  let comped = false;
  let graceEndsAt: string | null = null;
  let graceDaysRemaining = 0;
  let trialDaysRemaining = 0;

  if (exemption.exempt) {
    effectivePlanCode = enterprisePlan?.plan_code || 'enterprise';
    lifecycleStatus = 'ACTIVE';
  } else if (isExplicitSuspended) {
    effectivePlanCode = 'free';
    lifecycleStatus = 'SUSPENDED';
    downgradeStage = 'downgraded';
  } else {
    if (isPaidWindowValid || isInPaidGrace) {
      effectivePlanCode = storedPlan?.plan_code || storedPlanCode;
      if (isInPaidGrace) {
        lifecycleStatus = 'GRACE_PERIOD';
        downgradeStage = 'grace_period';
        graceEndsAt = new Date(computedGraceEndsMs).toISOString();
        graceDaysRemaining = Math.max(1, Math.ceil((computedGraceEndsMs - nowMs) / DAY_MS));
      } else {
        lifecycleStatus = sub?.cancel_at_period_end ? 'CANCELLED' : 'ACTIVE';
        const daysLeft = Math.ceil((paidUntilMs - nowMs) / DAY_MS);
        downgradeStage = daysLeft <= 3 ? 'soft_warning' : 'none';
      }
    } else if (isTrialWindow || isTrialGrace) {
      onTrial = true;
      effectivePlanCode =
        resolveEffectivePlan(input.plans, trialPlanCode, asOfDate)?.plan_code || 'growth';
      if (isTrialGrace) {
        lifecycleStatus = 'GRACE_PERIOD';
        downgradeStage = 'grace_period';
        const endMs = trialEndsMs + defaultGraceDays * DAY_MS;
        graceEndsAt = new Date(endMs).toISOString();
        graceDaysRemaining = Math.max(1, Math.ceil((endMs - nowMs) / DAY_MS));
      } else {
        lifecycleStatus = 'TRIAL';
        trialDaysRemaining = Math.max(1, Math.ceil((trialEndsMs - nowMs) / DAY_MS));
        downgradeStage = trialDaysRemaining <= 3 ? 'soft_warning' : 'trial';
      }
    } else if (isPaidExpired && autoSuspendAfterGrace) {
      effectivePlanCode = 'free';
      lifecycleStatus = 'SUSPENDED';
      downgradeStage = 'downgraded';
    } else if (isExplicitCancelledImmediate) {
      effectivePlanCode = 'free';
      lifecycleStatus = 'CANCELLED';
      downgradeStage = 'downgraded';
    } else if (isPaidExpired || (isTrialExpired && storedPlanCode === 'free')) {
      effectivePlanCode = 'free';
      lifecycleStatus = 'DOWNGRADED';
      downgradeStage = 'downgraded';
    } else {
      effectivePlanCode = storedPlanCode === 'free' ? 'free' : storedPlanCode;
      lifecycleStatus = sub?.status || 'ACTIVE';
    }

    if (activeOverride?.comp_free_tier && !isExplicitSuspended) {
      const compPlan = resolveEffectivePlan(
        input.plans,
        normalizeSubscriptionTierId(activeOverride.comp_free_tier),
        asOfDate
      );
      const curRank = resolveEffectivePlan(input.plans, effectivePlanCode, asOfDate)?.tier_rank ?? 0;
      if (compPlan && compPlan.plan_code !== 'free') {
        comped = true;
        onTrial = false;
        if (compPlan.tier_rank >= curRank) {
          effectivePlanCode = compPlan.plan_code;
        }
        lifecycleStatus = 'ACTIVE';
        downgradeStage = 'none';
      }
    }
  }

  const isSuspended = lifecycleStatus === 'SUSPENDED' && !exemption.exempt;
  const effectivePlan =
    resolveEffectivePlan(input.plans, effectivePlanCode, asOfDate) ||
    freePlan ||
    storedPlan;

  const resolvedPlanCode = effectivePlan?.plan_code || effectivePlanCode;
  const entMap = resolveEffectivePlanEntitlements(input.planEntitlements, resolvedPlanCode, asOfDate);

  // Merge active add-ons from business_subscription_addons + legacy eTIMS fallback
  const addonFlags: Record<string, boolean | string> = {};
  const addonDeltas: Record<string, number> = {};
  const addonModules = new Set<string>();
  const activeAddonsSummary: ActiveAddonSummary[] = [];

  for (const bAddon of input.businessAddons) {
    if (isSuspended) continue;
    if (bAddon.status !== 'ACTIVE' && bAddon.status !== 'GRACE_PERIOD') continue;
    const expMs = bAddon.expires_at ? Date.parse(bAddon.expires_at) : NaN;
    if (bAddon.expires_at && Number.isFinite(expMs) && expMs <= nowMs) {
      // Allow grace window matching plan grace days when status is GRACE_PERIOD
      if (!(bAddon.status === 'GRACE_PERIOD' && expMs + graceMs > nowMs)) {
        continue;
      }
    }
    const spec = resolveEffectiveAddon(input.addonsCatalog, bAddon.addon_code, asOfDate);
    if (!spec) continue;
    const qty = Math.max(1, Math.trunc(Number(bAddon.quantity || 1)));
    const grants = parseAddonGrants(spec.grants_json);
    if (grants.feature_flags) {
      for (const [fk, fv] of Object.entries(grants.feature_flags)) {
        addonFlags[fk] = fv;
      }
    }
    if (grants.allowance_deltas) {
      for (const [ak, av] of Object.entries(grants.allowance_deltas)) {
        addonDeltas[ak] = (addonDeltas[ak] || 0) + Math.trunc(Number(av || 0)) * qty;
      }
    }
    if (Array.isArray(grants.modules)) {
      for (const modName of grants.modules) {
        if (modName) addonModules.add(modName);
      }
    }
    activeAddonsSummary.push({
      addon_code: bAddon.addon_code,
      name: spec.name,
      quantity: qty,
      status: bAddon.status,
      source: bAddon.source,
      billing_cycle: bAddon.billing_cycle === 'annual' ? 'annual' : 'monthly',
      unit_price_minor: Math.max(0, Math.trunc(Number(bAddon.unit_price_minor || 0))),
      expires_at: bAddon.expires_at,
    });
  }

  // Legacy eTIMS add-on bridge when no business_subscription_addons row for kra_etims exists
  const hasKraAddonRow = input.businessAddons.some((a) => a.addon_code === 'kra_etims');
  const legacyEtimsExpStr = input.legacyEtimsExpiresAt || null;
  const legacyEtimsExpMs = legacyEtimsExpStr ? Date.parse(legacyEtimsExpStr) : NaN;
  const legacyEtimsValid =
    !isSuspended &&
    !hasKraAddonRow &&
    Boolean(input.legacyEtimsEnabled) &&
    (Number.isFinite(legacyEtimsExpMs)
      ? legacyEtimsExpMs > nowMs
      : input.legacyEtimsSource === 'admin_override');
  if (legacyEtimsValid) {
    addonFlags['gate.kra_etims'] = true;
    addonModules.add('etims');
  }

  const { feature_gates, modules, flat_map } = extractGatesAndModulesFromMap(entMap, {
    exempt: exemption.exempt,
    addonFlags,
    addonModules,
    suspended: isSuspended,
  });

  // Allowances: plan base + purchased branches/terminals/employees + add-on allowance deltas
  const purchasedBranches =
    !isSuspended && (isPaidWindowValid || isInPaidGrace || comped)
      ? Math.max(0, Math.trunc(Number(sub?.purchased_branches || 0)))
      : 0;
  const purchasedTerminals =
    !isSuspended && (isPaidWindowValid || isInPaidGrace || comped)
      ? Math.max(0, Math.trunc(Number(sub?.purchased_terminals || 0)))
      : 0;
  const purchasedEmployees =
    !isSuspended && (isPaidWindowValid || isInPaidGrace || comped)
      ? Math.max(0, Math.trunc(Number(sub?.purchased_employees || 0)))
      : 0;

  const vertCap = resolveEffectiveVerticalSkuCap(
    input.verticalCaps,
    resolvedPlanCode,
    businessType,
    asOfDate
  );
  const baseFreeVertCap = resolveEffectiveVerticalSkuCap(
    input.verticalCaps,
    'free',
    businessType,
    asOfDate
  );
  const baseFreeSkuLimit =
    baseFreeVertCap.found && baseFreeVertCap.max_skus !== null
      ? baseFreeVertCap.max_skus
      : getLimitEntitlement(
          resolveEffectivePlanEntitlements(input.planEntitlements, 'free', asOfDate),
          'max_skus',
          DEFAULT_FREE_BASE_SKUS
        ) ?? DEFAULT_FREE_BASE_SKUS;

  const baseMaxSkus = exemption.exempt
    ? null
    : vertCap.found
      ? vertCap.max_skus
      : getLimitEntitlement(entMap, 'max_skus', null);
  const maxSkus =
    baseMaxSkus === null ? null : baseMaxSkus + (addonDeltas.max_skus || 0);

  const includedBranches = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'included_branches', 1);
  const baseMaxBranches = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'max_branches', includedBranches);
  const maxBranches =
    baseMaxBranches === null
      ? null
      : baseMaxBranches + purchasedBranches + (addonDeltas.max_branches || 0);

  const includedTerminals = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'included_terminals', 1);
  const baseMaxTerminals = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'max_terminals', includedTerminals);
  const maxTills =
    baseMaxTerminals === null
      ? null
      : baseMaxTerminals + purchasedTerminals + (addonDeltas.max_terminals || 0);

  const includedEmployees = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'included_employees', 1);
  const baseMaxEmployees = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'max_employees', includedEmployees);
  const maxUsers =
    baseMaxEmployees === null
      ? null
      : baseMaxEmployees + purchasedEmployees + (addonDeltas.max_employees || 0);

  const baseMaxManagers = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'max_managers', 0);
  const maxManagers =
    baseMaxManagers === null ? null : baseMaxManagers + (addonDeltas.max_managers || 0);

  const baseStorageBytes = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'storage_bytes', 26_214_400);
  const storageBytesLimit =
    baseStorageBytes === null ? null : baseStorageBytes + (addonDeltas.storage_bytes || 0);

  const maxFileBytes = exemption.exempt
    ? null
    : getLimitEntitlement(entMap, 'max_file_bytes', 2_097_152);

  // Usage meters (bounded snapshot + live staff breakdown)
  const meters = input.usageMeters;
  const allStaff = input.staff || [];
  const activeStaff = allStaff.filter((s) => s.active !== false);
  const pausedStaffCount = allStaff.filter(
    (s) => s.status === 'paused_by_downgrade' && s.active === false
  ).length;
  const activeManagerCount =
    allStaff.length > 0
      ? activeStaff.filter((s) => s.role === 'manager').length
      : Math.max(0, Math.trunc(Number(meters?.managers_used || 0)));
  const activeCashierCount =
    allStaff.length > 0
      ? activeStaff.filter((s) => s.role !== 'manager').length
      : Math.max(0, Math.trunc(Number(meters?.employees_used || 1)));
  const activeStaffCount =
    allStaff.length > 0 ? activeStaff.length : activeManagerCount + activeCashierCount;

  const skuCount = Math.max(0, Math.trunc(Number(meters?.skus_used || 0)));
  const branchesUsed = Math.max(1, Math.trunc(Number(meters?.branches_used || 1)));
  const terminalsUsed = Math.max(1, Math.trunc(Number(meters?.terminals_used || 1)));
  const storageBytesUsed = Math.max(0, Math.trunc(Number(meters?.storage_bytes_used || 0)));
  const etimsSubmissionsMonth = Math.max(
    0,
    Math.trunc(Number(meters?.etims_submissions_month || 0))
  );

  const nearSkuCap =
    maxSkus !== null && maxSkus > 0 ? skuCount >= Math.ceil(maxSkus * 0.8) : false;
  const atSkuCap = maxSkus !== null && maxSkus > 0 ? skuCount >= maxSkus : false;

  const planIncludesEtims =
    exemption.exempt || (!isSuspended && getBooleanEntitlement(entMap, 'gate.kra_etims', false));
  const kraAddonRow = activeAddonsSummary.find((a) => a.addon_code === 'kra_etims');
  const resolvedEtimsEnabled = feature_gates.kra_etims;
  const resolvedEtimsSource: EtimsBillingSource = !resolvedEtimsEnabled
    ? 'disabled'
    : planIncludesEtims
      ? kraAddonRow?.source === 'admin_override'
        ? 'admin_override'
        : 'tier_included'
      : kraAddonRow?.source === 'admin_override' || legacyEtimsValid && input.legacyEtimsSource === 'admin_override'
        ? 'admin_override'
        : 'addon_paid';

  const resolvedEtimsExpiresAt =
    resolvedEtimsSource === 'tier_included'
      ? paidUntilStr || trialEndsStr || null
      : kraAddonRow?.expires_at || legacyEtimsExpStr;

  flat_map.max_skus = maxSkus;
  flat_map.included_branches = includedBranches;
  flat_map.max_branches = maxBranches;
  flat_map.included_terminals = includedTerminals;
  flat_map.max_terminals = maxTills;
  flat_map.included_employees = includedEmployees;
  flat_map.max_employees = maxUsers;
  flat_map.max_managers = maxManagers;
  flat_map.storage_bytes = storageBytesLimit;
  flat_map.max_file_bytes = maxFileBytes;

  return {
    uid: input.businessId,
    business_type: businessType,
    exempt: exemption.exempt,
    exempt_reason: exemption.reason,
    comped,
    comp_expires_at: comped ? activeOverride?.expires_at || null : null,
    comp_reason: comped || overrideDiscountPct > 0 ? activeOverride?.reason || null : null,
    discount_pct: overrideDiscountPct,
    stored_tier: coerceLegacyTierId(storedPlanCode),
    effective_tier: coerceLegacyTierId(resolvedPlanCode),
    billing: billingCycle,
    paid_until: paidUntilStr,
    is_paid_active: isPaidWindowValid || isInPaidGrace,
    on_growth_trial: onTrial,
    trial_started_at: trialStartedStr,
    trial_ends_at: trialEndsStr,
    trial_days_remaining: trialDaysRemaining,
    downgrade_stage: downgradeStage,
    grace_ends_at: graceEndsAt,
    grace_days_remaining: graceDaysRemaining,
    max_skus: maxSkus,
    base_free_sku_limit:
      maxSkus !== null && resolvedPlanCode === 'free' ? maxSkus : baseFreeSkuLimit,
    max_tills: maxTills,
    max_users: maxUsers,
    max_managers: maxManagers,
    max_branches: maxBranches,
    sku_count: skuCount,
    active_staff_count: activeStaffCount,
    active_cashier_count: activeCashierCount,
    active_manager_count: activeManagerCount,
    paused_staff_count: pausedStaffCount,
    near_sku_cap: nearSkuCap,
    at_sku_cap: atSkuCap,
    etims_enabled: resolvedEtimsEnabled,
    etims_expires_at: resolvedEtimsExpiresAt,
    etims_source: resolvedEtimsSource,
    etims_override_reason:
      resolvedEtimsSource === 'admin_override'
        ? kraAddonRow
          ? input.businessAddons.find((a) => a.addon_code === 'kra_etims')?.override_reason || null
          : input.legacyEtimsOverrideReason || null
        : null,
    feature_gates,
    evaluated_by: 'cloudflare_worker',
    evaluated_at: new Date(nowMs).toISOString(),
    plan_code: resolvedPlanCode,
    plan_label: effectivePlan?.label || resolvedPlanCode,
    status: lifecycleStatus,
    billing_cycle: billingCycle,
    is_suspended: isSuspended,
    suspended_at: sub?.suspended_at || null,
    suspension_reason: sub?.suspension_reason || null,
    cancelled_at: sub?.cancelled_at || null,
    cancel_at_period_end: Boolean(sub?.cancel_at_period_end),
    cancellation_reason: sub?.cancellation_reason || null,
    credit_balance_minor: Math.max(0, Math.trunc(Number(sub?.credit_balance_minor || 0))),
    discount_code: sub?.discount_code || null,
    included_branches: includedBranches,
    included_terminals: includedTerminals,
    included_employees: includedEmployees,
    purchased_branches: purchasedBranches,
    purchased_terminals: purchasedTerminals,
    purchased_employees: purchasedEmployees,
    storage_bytes_limit: storageBytesLimit,
    max_file_bytes: maxFileBytes,
    storage_bytes_used: storageBytesUsed,
    branches_used: branchesUsed,
    terminals_used: terminalsUsed,
    employees_used: activeCashierCount,
    managers_used: activeManagerCount,
    etims_submissions_month: etimsSubmissionsMonth,
    active_addons: activeAddonsSummary,
    modules,
    entitlements_map: flat_map,
    sync_interval_min: Math.max(1, Math.trunc(Number(effectivePlan?.sync_interval_min || 60))),
    offline_grace_days: Math.max(0, Math.trunc(Number(effectivePlan?.offline_grace_days ?? 3))),
    pricing_snapshot: {
      monthly_price_minor: Math.max(0, Math.trunc(Number(effectivePlan?.monthly_price_minor || 0))),
      annual_price_minor: Math.max(0, Math.trunc(Number(effectivePlan?.annual_price_minor || 0))),
      per_branch_monthly_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_branch_monthly_minor || 0))),
      per_branch_annual_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_branch_annual_minor || 0))),
      per_terminal_monthly_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_terminal_monthly_minor || 0))),
      per_terminal_annual_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_terminal_annual_minor || 0))),
      per_employee_monthly_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_employee_monthly_minor || 0))),
      per_employee_annual_minor: Math.max(0, Math.trunc(Number(effectivePlan?.per_employee_annual_minor || 0))),
    },
  };
}

export function calculateCyclePricesForPlan(opts: {
  plan: SubscriptionPlanRow;
  billingCycle: BillingCycle;
  extraBranches: number;
  extraTerminals: number;
  extraEmployees: number;
}): {
  base_minor: number;
  branches_minor: number;
  terminals_minor: number;
  employees_minor: number;
  total_minor: number;
} {
  const annual = opts.billingCycle === 'annual';
  const base_minor = Math.max(
    0,
    Math.trunc(Number(annual ? opts.plan.annual_price_minor : opts.plan.monthly_price_minor))
  );
  const perBranch = Math.max(
    0,
    Math.trunc(Number(annual ? opts.plan.per_branch_annual_minor : opts.plan.per_branch_monthly_minor))
  );
  const perTerminal = Math.max(
    0,
    Math.trunc(
      Number(annual ? opts.plan.per_terminal_annual_minor : opts.plan.per_terminal_monthly_minor)
    )
  );
  const perEmployee = Math.max(
    0,
    Math.trunc(
      Number(annual ? opts.plan.per_employee_annual_minor : opts.plan.per_employee_monthly_minor)
    )
  );
  const branches_minor = Math.max(0, Math.trunc(opts.extraBranches)) * perBranch;
  const terminals_minor = Math.max(0, Math.trunc(opts.extraTerminals)) * perTerminal;
  const employees_minor = Math.max(0, Math.trunc(opts.extraEmployees)) * perEmployee;
  return {
    base_minor,
    branches_minor,
    terminals_minor,
    employees_minor,
    total_minor: base_minor + branches_minor + terminals_minor + employees_minor,
  };
}

export function calculateSubscriptionProration(opts: {
  oldPlan: SubscriptionPlanRow | null;
  newPlan: SubscriptionPlanRow;
  oldBillingCycle: BillingCycle;
  newBillingCycle: BillingCycle;
  oldExtraBranches: number;
  newExtraBranches: number;
  oldExtraTerminals: number;
  newExtraTerminals: number;
  oldExtraEmployees: number;
  newExtraEmployees: number;
  oldPeriodStartIso: string | null;
  oldPeriodEndIso: string | null;
  nowMs: number;
}): ProrationBreakdown {
  const oldTotalMinor = opts.oldPlan
    ? calculateCyclePricesForPlan({
        plan: opts.oldPlan,
        billingCycle: opts.oldBillingCycle,
        extraBranches: opts.oldExtraBranches,
        extraTerminals: opts.oldExtraTerminals,
        extraEmployees: opts.oldExtraEmployees,
      }).total_minor
    : 0;

  const newTotalMinor = calculateCyclePricesForPlan({
    plan: opts.newPlan,
    billingCycle: opts.newBillingCycle,
    extraBranches: opts.newExtraBranches,
    extraTerminals: opts.newExtraTerminals,
    extraEmployees: opts.newExtraEmployees,
  }).total_minor;

  const endMs = opts.oldPeriodEndIso ? Date.parse(opts.oldPeriodEndIso) : NaN;
  const fallbackTotalDays = opts.oldBillingCycle === 'annual' ? 365 : 30;
  const startMs = opts.oldPeriodStartIso
    ? Date.parse(opts.oldPeriodStartIso)
    : Number.isFinite(endMs)
      ? endMs - fallbackTotalDays * DAY_MS
      : NaN;

  if (
    !opts.oldPlan ||
    !Number.isFinite(endMs) ||
    !Number.isFinite(startMs) ||
    endMs <= opts.nowMs ||
    endMs <= startMs ||
    (oldTotalMinor === 0 && opts.oldPlan.plan_code === 'free')
  ) {
    return {
      is_prorated: false,
      remaining_ms: 0,
      total_period_ms: 0,
      proration_factor_bps: 10000,
      old_cycle_total_minor: oldTotalMinor,
      new_cycle_total_minor: newTotalMinor,
      unused_credit_minor: 0,
      new_period_charge_minor: newTotalMinor,
      net_proration_minor: newTotalMinor,
    };
  }

  const totalPeriodMs = Math.max(DAY_MS, endMs - startMs);
  const remainingMs = Math.max(0, Math.min(totalPeriodMs, endMs - opts.nowMs));
  const factorBps = Math.max(0, Math.min(10000, Math.round((remainingMs * 10000) / totalPeriodMs)));

  const unusedCreditMinor = Math.round((oldTotalMinor * remainingMs) / totalPeriodMs);
  const newPeriodChargeMinor =
    opts.oldBillingCycle === opts.newBillingCycle
      ? Math.round((newTotalMinor * remainingMs) / totalPeriodMs)
      : newTotalMinor;
  const netProrationMinor = newPeriodChargeMinor - unusedCreditMinor;

  return {
    is_prorated: true,
    remaining_ms: remainingMs,
    total_period_ms: totalPeriodMs,
    proration_factor_bps: factorBps,
    old_cycle_total_minor: oldTotalMinor,
    new_cycle_total_minor: newTotalMinor,
    unused_credit_minor: unusedCreditMinor,
    new_period_charge_minor: newPeriodChargeMinor,
    net_proration_minor: netProrationMinor,
  };
}

export function resolveDiscountReductionMinor(opts: {
  discount: SubscriptionDiscountRow | null;
  overrideDiscountPct?: number;
  businessId: string;
  planCode: string;
  grossMinor: number;
  asOfDate: string;
}): { code: string | null; discount_minor: number; reason?: string } {
  const gross = Math.max(0, Math.trunc(opts.grossMinor));
  if (gross === 0) return { code: null, discount_minor: 0 };

  let bestDiscountMinor = 0;
  let bestCode: string | null = null;

  if (opts.overrideDiscountPct && opts.overrideDiscountPct > 0) {
    const pctBps = Math.min(10000, Math.max(0, Math.round(opts.overrideDiscountPct * 100)));
    bestDiscountMinor = Math.round((gross * pctBps) / 10000);
    bestCode = 'OVERRIDE_DISCOUNT';
  }

  const d = opts.discount;
  if (d) {
    if (!isRowActiveFlag(d.active)) {
      throw new EntitlementError(400, 'DISCOUNT_INACTIVE', `Discount code '${d.code}' is inactive.`);
    }
    if (d.business_id !== '*' && d.business_id !== opts.businessId) {
      throw new EntitlementError(403, 'DISCOUNT_FORBIDDEN', `Discount code '${d.code}' does not belong to this business.`);
    }
    if (!isEffectiveOnDate(d.valid_from, d.valid_to, opts.asOfDate)) {
      throw new EntitlementError(400, 'DISCOUNT_EXPIRED', `Discount code '${d.code}' is not valid on ${opts.asOfDate}.`);
    }
    if (d.max_redemptions !== null && d.max_redemptions !== undefined && d.redemptions_count >= d.max_redemptions) {
      throw new EntitlementError(400, 'DISCOUNT_MAX_REDEMPTIONS', `Discount code '${d.code}' has reached max redemptions.`);
    }
    if (d.applicable_plans_json) {
      try {
        const list = JSON.parse(d.applicable_plans_json) as unknown;
        if (Array.isArray(list) && list.length > 0 && !list.includes(opts.planCode) && !list.includes('*')) {
          throw new EntitlementError(400, 'DISCOUNT_PLAN_MISMATCH', `Discount code '${d.code}' does not apply to plan '${opts.planCode}'.`);
        }
      } catch (err) {
        if (err instanceof EntitlementError) throw err;
      }
    }

    const promoMinor =
      d.discount_type === 'percentage'
        ? Math.round((gross * Math.min(10000, Math.max(0, d.discount_bps))) / 10000)
        : Math.min(gross, Math.max(0, Math.trunc(d.discount_minor)));

    if (promoMinor >= bestDiscountMinor) {
      bestDiscountMinor = promoMinor;
      bestCode = d.code;
    }
  }

  return {
    code: bestCode,
    discount_minor: Math.min(gross, Math.max(0, bestDiscountMinor)),
  };
}

export function computeSubscriptionQuote(opts: {
  businessId: string;
  currentSubscription: BusinessSubscriptionRow | null;
  currentPlan: SubscriptionPlanRow | null;
  targetPlan: SubscriptionPlanRow;
  billingCycle: BillingCycle;
  extraBranches?: number;
  extraTerminals?: number;
  extraEmployees?: number;
  addons?: Array<{ addon: SubscriptionAddonRow; quantity: number }>;
  discount?: SubscriptionDiscountRow | null;
  overrideDiscountPct?: number;
  billingRules: readonly SubscriptionBillingRuleRow[];
  taxRateRules: readonly TaxRateRuleRow[];
  prorate?: boolean;
  applyCreditBalance?: boolean;
  action?: 'subscribe' | 'upgrade' | 'downgrade' | 'renew' | 'seats' | 'addon' | 'reactivate';
  nowMs?: number;
}): SubscriptionQuoteResult {
  const nowMs = opts.nowMs ?? Date.now();
  const asOfDate = isoDateFromMs(nowMs);
  const sub = opts.currentSubscription;
  const extraBranches = Math.max(
    0,
    Math.trunc(opts.extraBranches ?? sub?.purchased_branches ?? 0)
  );
  const extraTerminals = Math.max(
    0,
    Math.trunc(opts.extraTerminals ?? sub?.purchased_terminals ?? 0)
  );
  const extraEmployees = Math.max(
    0,
    Math.trunc(opts.extraEmployees ?? sub?.purchased_employees ?? 0)
  );

  const monthlyDays = Math.max(
    28,
    Math.trunc(
      Number(resolveEffectiveBillingRule(opts.billingRules, 'MONTHLY_CYCLE_DAYS', asOfDate)?.value_int ?? 30)
    )
  );
  const annualDays = Math.max(
    360,
    Math.trunc(
      Number(resolveEffectiveBillingRule(opts.billingRules, 'ANNUAL_CYCLE_DAYS', asOfDate)?.value_int ?? 365)
    )
  );
  const cycleDays = opts.billingCycle === 'annual' ? annualDays : monthlyDays;

  const isCurrentlyActivePaid =
    Boolean(sub) &&
    Boolean(opts.currentPlan) &&
    opts.currentPlan!.plan_code !== 'free' &&
    sub!.status !== 'SUSPENDED' &&
    sub!.status !== 'CANCELLED' &&
    sub!.status !== 'DOWNGRADED' &&
    Boolean(sub!.current_period_end) &&
    Date.parse(sub!.current_period_end!) > nowMs;

  const shouldProrate =
    opts.prorate !== false &&
    isCurrentlyActivePaid &&
    opts.action !== 'renew' &&
    opts.action !== 'reactivate' &&
    (opts.action === 'upgrade' ||
      opts.action === 'downgrade' ||
      opts.action === 'seats' ||
      opts.action === 'addon' ||
      Boolean(
        opts.currentPlan &&
          (opts.currentPlan.plan_code !== opts.targetPlan.plan_code ||
            extraBranches !== (sub?.purchased_branches || 0) ||
            extraTerminals !== (sub?.purchased_terminals || 0) ||
            extraEmployees !== (sub?.purchased_employees || 0))
      ));

  const proration = shouldProrate
    ? calculateSubscriptionProration({
        oldPlan: opts.currentPlan,
        newPlan: opts.targetPlan,
        oldBillingCycle: sub?.billing_cycle === 'annual' ? 'annual' : 'monthly',
        newBillingCycle: opts.billingCycle,
        oldExtraBranches: sub?.purchased_branches || 0,
        newExtraBranches: extraBranches,
        oldExtraTerminals: sub?.purchased_terminals || 0,
        newExtraTerminals: extraTerminals,
        oldExtraEmployees: sub?.purchased_employees || 0,
        newExtraEmployees: extraEmployees,
        oldPeriodStartIso: sub?.current_period_start || null,
        oldPeriodEndIso: sub?.current_period_end || null,
        nowMs,
      })
    : {
        is_prorated: false,
        remaining_ms: 0,
        total_period_ms: 0,
        proration_factor_bps: 10000,
        old_cycle_total_minor: 0,
        new_cycle_total_minor: calculateCyclePricesForPlan({
          plan: opts.targetPlan,
          billingCycle: opts.billingCycle,
          extraBranches,
          extraTerminals,
          extraEmployees,
        }).total_minor,
        unused_credit_minor: 0,
        new_period_charge_minor: calculateCyclePricesForPlan({
          plan: opts.targetPlan,
          billingCycle: opts.billingCycle,
          extraBranches,
          extraTerminals,
          extraEmployees,
        }).total_minor,
        net_proration_minor: calculateCyclePricesForPlan({
          plan: opts.targetPlan,
          billingCycle: opts.billingCycle,
          extraBranches,
          extraTerminals,
          extraEmployees,
        }).total_minor,
      };

  const lines: QuoteLineItem[] = [];
  const planPrices = calculateCyclePricesForPlan({
    plan: opts.targetPlan,
    billingCycle: opts.billingCycle,
    extraBranches,
    extraTerminals,
    extraEmployees,
  });

  if (opts.action !== 'addon') {
    const factor = proration.is_prorated ? proration.proration_factor_bps : 10000;
    const baseCharge = proration.is_prorated
      ? Math.round((planPrices.base_minor * proration.remaining_ms) / Math.max(1, proration.total_period_ms))
      : planPrices.base_minor;

    lines.push({
      line_type: proration.is_prorated ? 'PRORATION_CHARGE' : 'PLAN_BASE',
      item_code: opts.targetPlan.plan_code,
      description: `${opts.targetPlan.label} (${opts.billingCycle})${proration.is_prorated ? ' — prorated' : ''}`,
      quantity: 1,
      unit_price_minor: planPrices.base_minor,
      proration_factor_bps: factor,
      amount_minor: baseCharge,
    });

    if (extraBranches > 0 && planPrices.branches_minor > 0) {
      const amt = proration.is_prorated
        ? Math.round((planPrices.branches_minor * proration.remaining_ms) / Math.max(1, proration.total_period_ms))
        : planPrices.branches_minor;
      lines.push({
        line_type: 'EXTRA_BRANCHES',
        item_code: 'extra_branch',
        description: `Extra Branches (${extraBranches})`,
        quantity: extraBranches,
        unit_price_minor: Math.trunc(planPrices.branches_minor / extraBranches),
        proration_factor_bps: factor,
        amount_minor: amt,
      });
    }
    if (extraTerminals > 0 && planPrices.terminals_minor > 0) {
      const amt = proration.is_prorated
        ? Math.round((planPrices.terminals_minor * proration.remaining_ms) / Math.max(1, proration.total_period_ms))
        : planPrices.terminals_minor;
      lines.push({
        line_type: 'EXTRA_TERMINALS',
        item_code: 'extra_terminal',
        description: `Extra Terminals / Tills (${extraTerminals})`,
        quantity: extraTerminals,
        unit_price_minor: Math.trunc(planPrices.terminals_minor / extraTerminals),
        proration_factor_bps: factor,
        amount_minor: amt,
      });
    }
    if (extraEmployees > 0 && planPrices.employees_minor > 0) {
      const amt = proration.is_prorated
        ? Math.round((planPrices.employees_minor * proration.remaining_ms) / Math.max(1, proration.total_period_ms))
        : planPrices.employees_minor;
      lines.push({
        line_type: 'EXTRA_EMPLOYEES',
        item_code: 'extra_employee',
        description: `Extra Employee Seats (${extraEmployees})`,
        quantity: extraEmployees,
        unit_price_minor: Math.trunc(planPrices.employees_minor / extraEmployees),
        proration_factor_bps: factor,
        amount_minor: amt,
      });
    }
  }

  let addonsSubtotalMinor = 0;
  const addonItems: SubscriptionQuoteResult['addons'] = [];
  for (const entry of opts.addons || []) {
    const qty = Math.max(1, Math.trunc(entry.quantity || 1));
    const unitMinor =
      opts.billingCycle === 'annual'
        ? entry.addon.annual_price_minor
        : entry.addon.monthly_price_minor;
    const rawTotal = unitMinor * qty;
    const amt = proration.is_prorated && opts.action !== 'renew'
      ? Math.round((rawTotal * proration.remaining_ms) / Math.max(1, proration.total_period_ms))
      : rawTotal;
    addonsSubtotalMinor += amt;
    addonItems.push({
      addon_code: entry.addon.addon_code,
      name: entry.addon.name,
      quantity: qty,
      amount_minor: amt,
    });
    lines.push({
      line_type: 'ADDON',
      item_code: entry.addon.addon_code,
      description: `${entry.addon.name} (${qty})`,
      quantity: qty,
      unit_price_minor: unitMinor,
      proration_factor_bps: proration.is_prorated ? proration.proration_factor_bps : 10000,
      amount_minor: amt,
    });
  }

  const grossBeforeCredit =
    (opts.action === 'addon' ? 0 : proration.new_period_charge_minor) + addonsSubtotalMinor;
  const prorationCreditMinor = opts.action === 'addon' ? 0 : proration.unused_credit_minor;
  if (prorationCreditMinor > 0) {
    lines.push({
      line_type: 'PRORATION_CREDIT',
      item_code: opts.currentPlan?.plan_code || 'previous_plan',
      description: `Unused period credit from ${opts.currentPlan?.label || 'previous plan'}`,
      quantity: 1,
      unit_price_minor: prorationCreditMinor,
      proration_factor_bps: proration.proration_factor_bps,
      amount_minor: -prorationCreditMinor,
    });
  }

  const netAfterProrationRaw = grossBeforeCredit - prorationCreditMinor;
  let newCreditEarnedMinor = 0;
  let taxableBaseBeforeDiscount = netAfterProrationRaw;
  if (netAfterProrationRaw < 0) {
    newCreditEarnedMinor = Math.abs(netAfterProrationRaw);
    taxableBaseBeforeDiscount = 0;
  }

  const discRes = resolveDiscountReductionMinor({
    discount: opts.discount || null,
    overrideDiscountPct: opts.overrideDiscountPct,
    businessId: opts.businessId,
    planCode: opts.targetPlan.plan_code,
    grossMinor: taxableBaseBeforeDiscount,
    asOfDate,
  });

  if (discRes.discount_minor > 0) {
    lines.push({
      line_type: 'DISCOUNT',
      item_code: discRes.code || 'DISCOUNT',
      description: `Discount (${discRes.code})`,
      quantity: 1,
      unit_price_minor: discRes.discount_minor,
      proration_factor_bps: 10000,
      amount_minor: -discRes.discount_minor,
    });
  }

  const afterDiscountMinor = Math.max(0, taxableBaseBeforeDiscount - discRes.discount_minor);
  const existingCreditBal = Math.max(0, Math.trunc(Number(sub?.credit_balance_minor || 0)));
  const appliedCreditBalanceMinor =
    opts.applyCreditBalance === false ? 0 : Math.min(existingCreditBal, afterDiscountMinor);
  const creditBalanceRemainingMinor =
    existingCreditBal - appliedCreditBalanceMinor + newCreditEarnedMinor;

  if (appliedCreditBalanceMinor > 0) {
    lines.push({
      line_type: 'CREDIT_BALANCE_APPLIED',
      item_code: 'CREDIT_BALANCE',
      description: 'Applied subscription credit balance',
      quantity: 1,
      unit_price_minor: appliedCreditBalanceMinor,
      proration_factor_bps: 10000,
      amount_minor: -appliedCreditBalanceMinor,
    });
  }

  const netTaxableMinor = Math.max(0, afterDiscountMinor - appliedCreditBalanceMinor);
  const taxPolicy = resolveEffectiveTaxPolicy({
    billingRules: opts.billingRules,
    taxRateRules: opts.taxRateRules,
    asOfDate,
  });
  const taxMinor =
    taxPolicy.applicable && taxPolicy.rate_bps > 0 && netTaxableMinor > 0
      ? Math.round((netTaxableMinor * taxPolicy.rate_bps) / 10000)
      : 0;

  if (taxMinor > 0) {
    lines.push({
      line_type: 'TAX',
      item_code: taxPolicy.tax_ty_cd,
      description: `Tax (${taxPolicy.tax_ty_cd} @ ${(taxPolicy.rate_bps / 100).toFixed(2)}%)`,
      quantity: 1,
      unit_price_minor: netTaxableMinor,
      proration_factor_bps: 10000,
      amount_minor: taxMinor,
    });
  }

  const totalDueMinor = netTaxableMinor + taxMinor;

  const isUpgrade = Boolean(
    opts.currentPlan && opts.targetPlan.tier_rank > opts.currentPlan.tier_rank
  );
  const isDowngrade = Boolean(
    opts.currentPlan && opts.targetPlan.tier_rank < opts.currentPlan.tier_rank
  );

  let invoiceType: SubscriptionInvoiceType = 'NEW_SUBSCRIPTION';
  if (opts.action === 'renew') invoiceType = 'RENEWAL';
  else if (opts.action === 'reactivate') invoiceType = 'REACTIVATION';
  else if (opts.action === 'addon') invoiceType = 'ADDON_PURCHASE';
  else if (opts.action === 'seats') invoiceType = 'SEAT_CHANGE';
  else if (isUpgrade) invoiceType = 'UPGRADE_PRORATION';
  else if (isDowngrade) invoiceType = 'DOWNGRADE_ADJUSTMENT';

  const curEndMs = sub?.current_period_end ? Date.parse(sub.current_period_end) : NaN;
  const periodStartMs =
    opts.action === 'renew' && Number.isFinite(curEndMs) && curEndMs > nowMs
      ? curEndMs
      : nowMs;
  const periodEndMs =
    proration.is_prorated &&
    opts.action !== 'renew' &&
    (sub?.billing_cycle === opts.billingCycle) &&
    Number.isFinite(curEndMs) &&
    curEndMs > nowMs
      ? curEndMs
      : periodStartMs + cycleDays * DAY_MS;

  return {
    business_id: opts.businessId,
    invoice_type: invoiceType,
    target_plan_code: opts.targetPlan.plan_code,
    target_plan_label: opts.targetPlan.label,
    billing_cycle: opts.billingCycle,
    currency: opts.targetPlan.billing_currency || 'KES',
    extra_branches: extraBranches,
    extra_terminals: extraTerminals,
    extra_employees: extraEmployees,
    addons: addonItems,
    proration,
    lines,
    subtotal_minor: grossBeforeCredit,
    proration_credit_minor: prorationCreditMinor,
    discount_code: discRes.code,
    discount_minor: discRes.discount_minor,
    applied_credit_balance_minor: appliedCreditBalanceMinor,
    credit_balance_remaining_minor: creditBalanceRemainingMinor,
    tax_policy: taxPolicy,
    tax_minor: taxMinor,
    total_due_minor: totalDueMinor,
    period_start: new Date(periodStartMs).toISOString(),
    period_end: new Date(periodEndMs).toISOString(),
    is_upgrade: isUpgrade,
    is_downgrade: isDowngrade,
  };
}

export function assertModuleEntitled(
  entitlements: EvaluatedBusinessEntitlements,
  moduleKey: string
): void {
  if (entitlements.exempt) return;
  if (entitlements.is_suspended) {
    throw new EntitlementError(
      402,
      'SUBSCRIPTION_SUSPENDED',
      'Your subscription is suspended. Reactivate your plan to use this module.',
      { module: moduleKey, status: entitlements.status }
    );
  }
  if (!entitlements.modules[moduleKey]) {
    throw new EntitlementError(
      402,
      'ENTITLEMENT_MODULE_REQUIRED',
      `Module '${moduleKey}' is not included in your current ${entitlements.plan_label} plan.`,
      { module: moduleKey, plan_code: entitlements.plan_code }
    );
  }
}

export function assertFeatureGateEntitled(
  entitlements: EvaluatedBusinessEntitlements,
  gateKey: keyof BusinessFeatureGates
): void {
  if (entitlements.exempt) return;
  if (entitlements.is_suspended) {
    throw new EntitlementError(
      402,
      'SUBSCRIPTION_SUSPENDED',
      'Your subscription is suspended. Reactivate your plan to access this feature.',
      { gate: gateKey, status: entitlements.status }
    );
  }
  const val = entitlements.feature_gates[gateKey];
  if (val === false || val === 'read_only' || val === 'preview') {
    throw new EntitlementError(
      402,
      'ENTITLEMENT_FEATURE_REQUIRED',
      `Feature '${String(gateKey)}' requires a higher plan or matching add-on module.`,
      { gate: gateKey, plan_code: entitlements.plan_code }
    );
  }
}

export function assertMeteredQuota(
  entitlements: EvaluatedBusinessEntitlements,
  metricKey: EntitlementMetricKey,
  projectedTotal: number
): void {
  if (entitlements.exempt) return;
  if (entitlements.is_suspended) {
    throw new EntitlementError(
      402,
      'SUBSCRIPTION_SUSPENDED',
      'Subscription suspended: write quota blocked until reactivated.',
      { metric: metricKey, status: entitlements.status }
    );
  }
  const limitMap: Record<EntitlementMetricKey, number | null> = {
    skus_used: entitlements.max_skus,
    branches_used: entitlements.max_branches,
    terminals_used: entitlements.max_tills,
    employees_used: entitlements.max_users,
    managers_used: entitlements.max_managers,
    storage_bytes_used: entitlements.storage_bytes_limit,
    etims_submissions_month: null,
  };
  const cap = limitMap[metricKey];
  if (cap === null || cap === undefined) return;
  const projected = Math.max(0, Math.trunc(projectedTotal));
  if (projected > cap) {
    throw new EntitlementError(
      402,
      'QUOTA_EXCEEDED',
      `${metricKey} limit reached (${projected} / ${cap}) on ${entitlements.plan_label}. Upgrade or purchase extra capacity.`,
      { metric: metricKey, limit: cap, projected, plan_code: entitlements.plan_code }
    );
  }
}

function resolveTenantSettlementAccount(paymentMethod: string): string {
  const m = String(paymentMethod || '').toLowerCase();
  if (m === 'cash') return '1010';
  if (m === 'bank_transfer' || m === 'card') return '1030';
  return '1020'; // M-Pesa default
}

function resolvePlatformSettlementAccount(paymentMethod: string): string {
  const m = String(paymentMethod || '').toLowerCase();
  if (m === 'bank_transfer' || m === 'card') return '1020'; // Platform Bank
  return '1010'; // Platform M-Pesa
}

export function buildTenantSubscriptionJournalInput(opts: {
  businessId: string;
  branchId?: string;
  invoice: Pick<
    SubscriptionInvoiceRow,
    'id' | 'invoice_no' | 'plan_code' | 'total_minor' | 'tax_minor' | 'payment_method' | 'invoice_type'
  >;
  entryDate: string;
  actorUid?: string;
}): PostingJournalInput | null {
  const totalMinor = Math.max(0, Math.trunc(opts.invoice.total_minor));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.trunc(opts.invoice.tax_minor || 0)));
  const netExpenseMinor = totalMinor - taxMinor;
  const settlementCode = resolveTenantSettlementAccount(opts.invoice.payment_method);

  const lines: PostingLineInput[] = [];
  if (netExpenseMinor > 0) {
    lines.push({
      account_code: '5232',
      branch_id: opts.branchId || 'main',
      debit_minor: netExpenseMinor,
      credit_minor: 0,
      line_memo: `Maze ${opts.invoice.plan_code} (${opts.invoice.invoice_no})`,
      dimension_tag: `sub:${opts.invoice.plan_code}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '1350',
      branch_id: opts.branchId || 'main',
      debit_minor: taxMinor,
      credit_minor: 0,
      line_memo: `Subscription VAT (${opts.invoice.invoice_no})`,
      dimension_tag: `sub:${opts.invoice.plan_code}`,
    });
  }
  lines.push({
    account_code: settlementCode,
    branch_id: opts.branchId || 'main',
    debit_minor: 0,
    credit_minor: totalMinor,
    line_memo: `Paid via ${opts.invoice.payment_method} (${opts.invoice.invoice_no})`,
    dimension_tag: `sub:${opts.invoice.plan_code}`,
  });

  return {
    business_id: opts.businessId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'SAAS_BILLING',
    source_id: opts.invoice.id,
    memo: `Subscription ${opts.invoice.invoice_type} (${opts.invoice.invoice_no})`.slice(0, 200),
    created_by: opts.actorUid,
    lines,
  };
}

export function buildPlatformSubscriptionJournalInput(opts: {
  invoice: Pick<
    SubscriptionInvoiceRow,
    'id' | 'business_id' | 'invoice_no' | 'plan_code' | 'total_minor' | 'tax_minor' | 'payment_method' | 'invoice_type'
  >;
  isAddonOnly?: boolean;
  entryDate: string;
  actorUid?: string;
}): PostingJournalInput | null {
  const totalMinor = Math.max(0, Math.trunc(opts.invoice.total_minor));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.trunc(opts.invoice.tax_minor || 0)));
  const revenueMinor = totalMinor - taxMinor;
  const settlementCode = resolvePlatformSettlementAccount(opts.invoice.payment_method);
  const revenueCode = opts.isAddonOnly ? '4030' : '4010';

  const lines: PostingLineInput[] = [
    {
      account_code: settlementCode,
      branch_id: 'main',
      debit_minor: totalMinor,
      credit_minor: 0,
      line_memo: `Tenant ${opts.invoice.business_id} (${opts.invoice.invoice_no})`,
      dimension_tag: `tenant:${opts.invoice.business_id}`,
    },
  ];
  if (revenueMinor > 0) {
    lines.push({
      account_code: revenueCode,
      branch_id: 'main',
      debit_minor: 0,
      credit_minor: revenueMinor,
      line_memo: `SaaS ${opts.invoice.plan_code} revenue (${opts.invoice.invoice_no})`,
      dimension_tag: `tenant:${opts.invoice.business_id}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      branch_id: 'main',
      debit_minor: 0,
      credit_minor: taxMinor,
      line_memo: `Output VAT on ${opts.invoice.invoice_no}`,
      dimension_tag: `tenant:${opts.invoice.business_id}`,
    });
  }

  return {
    business_id: '__platform_admin__',
    branch_id: 'main',
    entry_date: opts.entryDate,
    source_type: 'SAAS_BILLING',
    source_id: opts.invoice.id,
    memo: `Platform SaaS ${opts.invoice.invoice_type} (${opts.invoice.invoice_no})`.slice(0, 200),
    created_by: opts.actorUid,
    lines,
  };
}

export function buildTenantSubscriptionRefundJournalInput(opts: {
  businessId: string;
  branchId?: string;
  refundId: string;
  invoiceNo: string;
  amountMinor: number;
  taxMinor: number;
  refundMethod: string;
  reason: string;
  entryDate: string;
  actorUid?: string;
}): PostingJournalInput | null {
  const totalMinor = Math.max(0, Math.trunc(opts.amountMinor));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.trunc(opts.taxMinor || 0)));
  const netMinor = totalMinor - taxMinor;
  const settlementCode = resolveTenantSettlementAccount(opts.refundMethod);

  const lines: PostingLineInput[] = [
    {
      account_code: settlementCode,
      branch_id: opts.branchId || 'main',
      debit_minor: totalMinor,
      credit_minor: 0,
      line_memo: `Subscription refund received (${opts.invoiceNo})`,
      dimension_tag: `refund:${opts.refundId}`,
    },
  ];
  if (netMinor > 0) {
    lines.push({
      account_code: '5232',
      branch_id: opts.branchId || 'main',
      debit_minor: 0,
      credit_minor: netMinor,
      line_memo: `Refund reversal (${opts.invoiceNo})`,
      dimension_tag: `refund:${opts.refundId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '1350',
      branch_id: opts.branchId || 'main',
      debit_minor: 0,
      credit_minor: taxMinor,
      line_memo: `Input VAT refund adjustment (${opts.invoiceNo})`,
      dimension_tag: `refund:${opts.refundId}`,
    });
  }

  return {
    business_id: opts.businessId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'SAAS_BILLING',
    source_id: opts.refundId,
    memo: `Subscription refund (${opts.invoiceNo}): ${opts.reason}`.slice(0, 200),
    entry_kind: 'REVERSAL',
    created_by: opts.actorUid,
    lines,
  };
}

export function buildPlatformSubscriptionRefundJournalInput(opts: {
  businessId: string;
  refundId: string;
  invoiceNo: string;
  amountMinor: number;
  taxMinor: number;
  refundMethod: string;
  reason: string;
  isAddonOnly?: boolean;
  entryDate: string;
  actorUid?: string;
}): PostingJournalInput | null {
  const totalMinor = Math.max(0, Math.trunc(opts.amountMinor));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.trunc(opts.taxMinor || 0)));
  const netMinor = totalMinor - taxMinor;
  const settlementCode = resolvePlatformSettlementAccount(opts.refundMethod);
  const revenueCode = opts.isAddonOnly ? '4030' : '4010';

  const lines: PostingLineInput[] = [];
  if (netMinor > 0) {
    lines.push({
      account_code: revenueCode,
      branch_id: 'main',
      debit_minor: netMinor,
      credit_minor: 0,
      line_memo: `SaaS revenue refund (${opts.invoiceNo})`,
      dimension_tag: `tenant:${opts.businessId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      branch_id: 'main',
      debit_minor: taxMinor,
      credit_minor: 0,
      line_memo: `Output VAT refund (${opts.invoiceNo})`,
      dimension_tag: `tenant:${opts.businessId}`,
    });
  }
  lines.push({
    account_code: settlementCode,
    branch_id: 'main',
    debit_minor: 0,
    credit_minor: totalMinor,
    line_memo: `Refund disbursed to ${opts.businessId} (${opts.invoiceNo})`,
    dimension_tag: `tenant:${opts.businessId}`,
  });

  return {
    business_id: '__platform_admin__',
    branch_id: 'main',
    entry_date: opts.entryDate,
    source_type: 'SAAS_BILLING',
    source_id: opts.refundId,
    memo: `Platform SaaS refund (${opts.invoiceNo}): ${opts.reason}`.slice(0, 200),
    entry_kind: 'REVERSAL',
    created_by: opts.actorUid,
    lines,
  };
}
