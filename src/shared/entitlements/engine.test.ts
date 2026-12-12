import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertFeatureGateEntitled,
  assertMeteredQuota,
  assertModuleEntitled,
  buildPlatformSubscriptionJournalInput,
  buildPlatformSubscriptionRefundJournalInput,
  buildTenantSubscriptionJournalInput,
  buildTenantSubscriptionRefundJournalInput,
  computeSubscriptionQuote,
  EntitlementError,
  evaluateBusinessEntitlementsPure,
  resolveEffectivePlan,
  resolveEffectiveTaxPolicy,
} from './engine.ts';
import type {
  BusinessSubscriptionAddonRow,
  BusinessSubscriptionRow,
  PlanEntitlementRow,
  PlanVerticalSkuCapRow,
  SubscriptionAddonRow,
  SubscriptionBillingRuleRow,
  SubscriptionDiscountRow,
  SubscriptionPlanRow,
  TaxRateRuleRow,
} from './types.ts';

const NOW_ISO = '2025-06-01T00:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const DAY_MS = 86_400_000;

function samplePlans(): SubscriptionPlanRow[] {
  return [
    {
      id: 'plan_free_2025',
      plan_code: 'free',
      label: 'Free',
      tagline: 'Free tier',
      tier_rank: 0,
      billing_currency: 'KES',
      monthly_price_minor: 0,
      annual_price_minor: 0,
      per_branch_monthly_minor: 50_000,
      per_branch_annual_minor: 500_000,
      per_terminal_monthly_minor: 20_000,
      per_terminal_annual_minor: 200_000,
      per_employee_monthly_minor: 10_000,
      per_employee_annual_minor: 100_000,
      trial_days: 30,
      grace_days: 3,
      offline_grace_days: 3,
      sync_interval_min: 60,
      is_public: 1,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      updated_at: NOW_ISO,
    },
    {
      id: 'plan_starter_2025',
      plan_code: 'starter',
      label: 'Starter',
      tagline: 'Starter tier',
      tier_rank: 1,
      billing_currency: 'KES',
      monthly_price_minor: 50_000, // 500 KES
      annual_price_minor: 500_000,
      per_branch_monthly_minor: 40_000,
      per_branch_annual_minor: 400_000,
      per_terminal_monthly_minor: 15_000,
      per_terminal_annual_minor: 150_000,
      per_employee_monthly_minor: 10_000,
      per_employee_annual_minor: 100_000,
      trial_days: 30,
      grace_days: 3,
      offline_grace_days: 3,
      sync_interval_min: 30,
      is_public: 1,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      updated_at: NOW_ISO,
    },
    {
      id: 'plan_growth_2025',
      plan_code: 'growth',
      label: 'Growth',
      tagline: 'Growth tier',
      tier_rank: 2,
      billing_currency: 'KES',
      monthly_price_minor: 200_000, // 2,000 KES
      annual_price_minor: 2_000_000,
      per_branch_monthly_minor: 35_000,
      per_branch_annual_minor: 350_000,
      per_terminal_monthly_minor: 15_000,
      per_terminal_annual_minor: 150_000,
      per_employee_monthly_minor: 8_000,
      per_employee_annual_minor: 80_000,
      trial_days: 30,
      grace_days: 3,
      offline_grace_days: 3,
      sync_interval_min: 10,
      is_public: 1,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      updated_at: NOW_ISO,
    },
  ];
}

function samplePlanEntitlements(): PlanEntitlementRow[] {
  return [
    { id: 'e1', plan_code: 'free', entitlement_key: 'max_skus', value_type: 'limit', bool_value: null, limit_value: 120, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e2', plan_code: 'free', entitlement_key: 'max_branches', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e3', plan_code: 'free', entitlement_key: 'max_terminals', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e4', plan_code: 'free', entitlement_key: 'max_employees', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e5', plan_code: 'free', entitlement_key: 'max_managers', value_type: 'limit', bool_value: null, limit_value: 0, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e6', plan_code: 'free', entitlement_key: 'storage_bytes', value_type: 'limit', bool_value: null, limit_value: 26_214_400, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e7', plan_code: 'free', entitlement_key: 'gate.kra_etims', value_type: 'boolean', bool_value: 0, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'e8', plan_code: 'free', entitlement_key: 'module.payroll_hr', value_type: 'boolean', bool_value: 0, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },

    { id: 's1', plan_code: 'starter', entitlement_key: 'max_skus', value_type: 'limit', bool_value: null, limit_value: 1000, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's2', plan_code: 'starter', entitlement_key: 'included_branches', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's3', plan_code: 'starter', entitlement_key: 'max_branches', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's4', plan_code: 'starter', entitlement_key: 'included_terminals', value_type: 'limit', bool_value: null, limit_value: 3, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's5', plan_code: 'starter', entitlement_key: 'max_terminals', value_type: 'limit', bool_value: null, limit_value: 3, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's6', plan_code: 'starter', entitlement_key: 'included_employees', value_type: 'limit', bool_value: null, limit_value: 5, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's7', plan_code: 'starter', entitlement_key: 'max_employees', value_type: 'limit', bool_value: null, limit_value: 5, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's8', plan_code: 'starter', entitlement_key: 'max_managers', value_type: 'limit', bool_value: null, limit_value: 0, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's9', plan_code: 'starter', entitlement_key: 'storage_bytes', value_type: 'limit', bool_value: null, limit_value: 262_144_000, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's10', plan_code: 'starter', entitlement_key: 'gate.credit_ledger_mode', value_type: 'string', bool_value: null, limit_value: null, text_value: 'full', effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's11', plan_code: 'starter', entitlement_key: 'gate.low_stock_alerts', value_type: 'boolean', bool_value: 1, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 's12', plan_code: 'starter', entitlement_key: 'module.crm_loyalty', value_type: 'boolean', bool_value: 1, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },

    { id: 'g1', plan_code: 'growth', entitlement_key: 'max_skus', value_type: 'limit', bool_value: null, limit_value: 3500, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g2', plan_code: 'growth', entitlement_key: 'max_branches', value_type: 'limit', bool_value: null, limit_value: 2, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g3', plan_code: 'growth', entitlement_key: 'max_terminals', value_type: 'limit', bool_value: null, limit_value: 6, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g4', plan_code: 'growth', entitlement_key: 'max_employees', value_type: 'limit', bool_value: null, limit_value: 10, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g5', plan_code: 'growth', entitlement_key: 'max_managers', value_type: 'limit', bool_value: null, limit_value: 1, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g6', plan_code: 'growth', entitlement_key: 'gate.kra_etims', value_type: 'boolean', bool_value: 1, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g7', plan_code: 'growth', entitlement_key: 'gate.daraja_stk_push', value_type: 'boolean', bool_value: 1, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
    { id: 'g8', plan_code: 'growth', entitlement_key: 'module.warehouse', value_type: 'boolean', bool_value: 1, limit_value: null, text_value: null, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
  ];
}

function sampleAddons(): SubscriptionAddonRow[] {
  return [
    {
      id: 'addon_etims',
      addon_code: 'kra_etims',
      name: 'KRA eTIMS Module',
      description: 'Fiscalization',
      billing_unit: 'flat',
      monthly_price_minor: 100_000,
      annual_price_minor: 1_000_000,
      grants_json: JSON.stringify({ feature_flags: { 'gate.kra_etims': true }, modules: ['etims'] }),
      min_plan_rank: 0,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      updated_at: NOW_ISO,
    },
    {
      id: 'addon_storage',
      addon_code: 'extra_storage_10gb',
      name: 'Extra Storage 10 GiB',
      description: '+10 GiB per unit',
      billing_unit: 'per_unit',
      monthly_price_minor: 30_000,
      annual_price_minor: 300_000,
      grants_json: JSON.stringify({ allowance_deltas: { storage_bytes: 10_737_418_240 } }),
      min_plan_rank: 0,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      updated_at: NOW_ISO,
    },
    {
      id: 'addon_payroll',
      addon_code: 'payroll_hr',
      name: 'Payroll & HR',
      description: 'PAYE/NSSF/SHIF',
      billing_unit: 'flat',
      monthly_price_minor: 120_000,
      annual_price_minor: 1_200_000,
      grants_json: JSON.stringify({ feature_flags: { 'module.payroll_hr': true }, modules: ['payroll_hr'] }),
      min_plan_rank: 1,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      updated_at: NOW_ISO,
    },
  ];
}

function sampleRules(taxApplicable = 0): SubscriptionBillingRuleRow[] {
  return [
    { id: 'r1', rule_key: 'SUBSCRIPTION_TAX_APPLICABLE_FLAG', value_int: taxApplicable, value_text: String(taxApplicable), effective_from: '2025-01-01', effective_to: null, verification_status: 'NEEDS_VERIFICATION', active: 1, updated_at: NOW_ISO },
    { id: 'r2', rule_key: 'SUBSCRIPTION_TAX_TY_CD', value_int: null, value_text: 'B', effective_from: '2025-01-01', effective_to: null, verification_status: 'NEEDS_VERIFICATION', active: 1, updated_at: NOW_ISO },
    { id: 'r3', rule_key: 'DEFAULT_TRIAL_DAYS', value_int: 30, value_text: '30', effective_from: '2025-01-01', effective_to: null, verification_status: 'NEEDS_VERIFICATION', active: 1, updated_at: NOW_ISO },
    { id: 'r4', rule_key: 'DEFAULT_GRACE_DAYS', value_int: 3, value_text: '3', effective_from: '2025-01-01', effective_to: null, verification_status: 'NEEDS_VERIFICATION', active: 1, updated_at: NOW_ISO },
    { id: 'r5', rule_key: 'MONTHLY_CYCLE_DAYS', value_int: 30, value_text: '30', effective_from: '2025-01-01', effective_to: null, verification_status: 'VERIFIED', active: 1, updated_at: NOW_ISO },
    { id: 'r6', rule_key: 'ANNUAL_CYCLE_DAYS', value_int: 365, value_text: '365', effective_from: '2025-01-01', effective_to: null, verification_status: 'VERIFIED', active: 1, updated_at: NOW_ISO },
  ];
}

const sampleTaxRates: TaxRateRuleRow[] = [
  { id: 'tax_b_2025', tax_ty_cd: 'B', rate_bps: 1600, effective_from: '2025-01-01', effective_to: null, verification_status: 'VERIFIED' },
];

test('effective-dated plan pricing & vertical SKU caps change without code edits', () => {
  const plans = [
    ...samplePlans(),
    {
      ...samplePlans()[1],
      id: 'plan_starter_2025_06',
      monthly_price_minor: 65_000,
      effective_from: '2025-06-01',
    },
  ];
  const MayPlan = resolveEffectivePlan(plans, 'starter', '2025-05-15');
  const JunePlan = resolveEffectivePlan(plans, 'starter', '2025-06-01');
  assert.equal(MayPlan?.monthly_price_minor, 50_000);
  assert.equal(JunePlan?.monthly_price_minor, 65_000);

  const verticalCaps: PlanVerticalSkuCapRow[] = [
    { id: 'vc1', plan_code: 'free', business_type: 'pharmacy', max_skus: 250, effective_from: '2025-01-01', effective_to: null, active: 1, updated_at: NOW_ISO },
  ];

  const ent = evaluateBusinessEntitlementsPure({
    businessId: 'biz_1',
    businessType: 'pharmacy',
    subscription: null,
    plans,
    planEntitlements: samplePlanEntitlements(),
    verticalCaps,
    addonsCatalog: sampleAddons(),
    businessAddons: [],
    billingRules: sampleRules(0),
    usageMeters: null,
    nowMs: NOW_MS,
  });
  assert.equal(ent.max_skus, 250);
  assert.equal(ent.evaluated_by, 'cloudflare_worker');
});

test('per-branch/terminal/employee seats + modular add-ons unlock limits and gates', () => {
  const sub: BusinessSubscriptionRow = {
    business_id: 'biz_seats',
    branch_id: 'main',
    plan_code: 'starter',
    status: 'ACTIVE',
    billing_cycle: 'monthly',
    purchased_branches: 2,
    purchased_terminals: 4,
    purchased_employees: 3,
    trial_started_at: null,
    trial_ends_at: null,
    trial_plan_code: null,
    current_period_start: new Date(NOW_MS - 5 * DAY_MS).toISOString(),
    current_period_end: new Date(NOW_MS + 25 * DAY_MS).toISOString(),
    grace_ends_at: null,
    suspended_at: null,
    suspension_reason: null,
    suspended_by: null,
    cancelled_at: null,
    cancel_at_period_end: 0,
    cancellation_reason: null,
    discount_code: null,
    discount_cycles_remaining: null,
    credit_balance_minor: 0,
    auto_renew: 1,
    last_invoice_id: null,
    last_evaluated_at: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };
  const activeAddons: BusinessSubscriptionAddonRow[] = [
    {
      id: 'ba1',
      business_id: 'biz_seats',
      branch_id: 'main',
      addon_code: 'extra_storage_10gb',
      quantity: 2,
      status: 'ACTIVE',
      source: 'addon_paid',
      billing_cycle: 'monthly',
      unit_price_minor: 30_000,
      started_at: NOW_ISO,
      expires_at: new Date(NOW_MS + 20 * DAY_MS).toISOString(),
      cancelled_at: null,
      override_reason: null,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
    {
      id: 'ba2',
      business_id: 'biz_seats',
      branch_id: 'main',
      addon_code: 'payroll_hr',
      quantity: 1,
      status: 'ACTIVE',
      source: 'addon_paid',
      billing_cycle: 'monthly',
      unit_price_minor: 120_000,
      started_at: NOW_ISO,
      expires_at: new Date(NOW_MS + 20 * DAY_MS).toISOString(),
      cancelled_at: null,
      override_reason: null,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
  ];

  const ent = evaluateBusinessEntitlementsPure({
    businessId: 'biz_seats',
    subscription: sub,
    plans: samplePlans(),
    planEntitlements: samplePlanEntitlements(),
    verticalCaps: [],
    addonsCatalog: sampleAddons(),
    businessAddons: activeAddons,
    billingRules: sampleRules(0),
    usageMeters: {
      business_id: 'biz_seats',
      branch_id: 'main',
      skus_used: 150,
      branches_used: 2,
      terminals_used: 5,
      employees_used: 6,
      managers_used: 0,
      storage_bytes_used: 500_000_000,
      etims_submissions_month: 0,
      etims_period_ym: '2025-06',
      last_metered_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
    nowMs: NOW_MS,
  });

  // Starter includes 1 branch, 3 terminals, 5 employees + purchased (2, 4, 3) => (3, 7, 8)
  assert.equal(ent.max_branches, 3);
  assert.equal(ent.max_tills, 7);
  assert.equal(ent.max_users, 8);
  // 250 MiB + 2 * 10 GiB
  assert.equal(ent.storage_bytes_limit, 262_144_000 + 2 * 10_737_418_240);
  assert.equal(ent.modules.payroll_hr, true);
  assert.equal(ent.modules.crm_loyalty, true);
  assert.equal(ent.feature_gates.kra_etims, false);

  assertModuleEntitled(ent, 'payroll_hr');
  assert.throws(() => assertModuleEntitled(ent, 'warehouse'), EntitlementError);
  assert.throws(() => assertMeteredQuota(ent, 'branches_used', 4), EntitlementError);
  assertMeteredQuota(ent, 'branches_used', 3);
});

test('mid-cycle upgrade proration, discounts, and effective-dated DB tax calculation', () => {
  const plans = samplePlans();
  const starterPlan = plans[1];
  const growthPlan = plans[2];

  const currentSub: BusinessSubscriptionRow = {
    business_id: 'biz_pro',
    branch_id: 'main',
    plan_code: 'starter',
    status: 'ACTIVE',
    billing_cycle: 'monthly',
    purchased_branches: 0,
    purchased_terminals: 0,
    purchased_employees: 0,
    trial_started_at: null,
    trial_ends_at: null,
    trial_plan_code: null,
    current_period_start: new Date(NOW_MS - 15 * DAY_MS).toISOString(),
    current_period_end: new Date(NOW_MS + 15 * DAY_MS).toISOString(),
    grace_ends_at: null,
    suspended_at: null,
    suspension_reason: null,
    suspended_by: null,
    cancelled_at: null,
    cancel_at_period_end: 0,
    cancellation_reason: null,
    discount_code: null,
    discount_cycles_remaining: null,
    credit_balance_minor: 0,
    auto_renew: 1,
    last_invoice_id: null,
    last_evaluated_at: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };

  const discount: SubscriptionDiscountRow = {
    id: 'disc_1',
    code: 'LAUNCH20',
    business_id: '*',
    name: '20% Off',
    discount_type: 'percentage',
    discount_bps: 2000,
    discount_minor: 0,
    duration_cycles: 3,
    max_redemptions: 100,
    redemptions_count: 1,
    applicable_plans_json: JSON.stringify(['growth', 'business']),
    valid_from: '2025-01-01',
    valid_to: '2025-12-31',
    active: 1,
    verification_status: 'VERIFIED',
    updated_at: NOW_ISO,
  };

  const taxPolicy = resolveEffectiveTaxPolicy({
    billingRules: sampleRules(1),
    taxRateRules: sampleTaxRates,
    asOfDate: '2025-06-01',
  });
  assert.equal(taxPolicy.applicable, true);
  assert.equal(taxPolicy.rate_bps, 1600);

  const quote = computeSubscriptionQuote({
    businessId: 'biz_pro',
    currentSubscription: currentSub,
    currentPlan: starterPlan,
    targetPlan: growthPlan,
    billingCycle: 'monthly',
    extraBranches: 1, // +35,000 minor/mo
    discount,
    billingRules: sampleRules(1),
    taxRateRules: sampleTaxRates,
    action: 'upgrade',
    nowMs: NOW_MS,
  });

  // 15 of 30 days remaining (50%)
  assert.equal(quote.proration.is_prorated, true);
  assert.equal(quote.proration.proration_factor_bps, 5000);
  // Old = 50,000 * 50% = 25,000 unused credit
  assert.equal(quote.proration_credit_minor, 25_000);
  // New = (200,000 + 35,000) * 50% = 117,500
  assert.equal(quote.subtotal_minor, 117_500);
  // Net before discount = 117,500 - 25,000 = 92,500
  // Discount 20% = 18,500
  assert.equal(quote.discount_minor, 18_500);
  // Net taxable = 74,000; VAT 16% = 11,840; Total = 85,840
  assert.equal(quote.tax_minor, 11_840);
  assert.equal(quote.total_due_minor, 85_840);
  assert.equal(quote.invoice_type, 'UPGRADE_PRORATION');
});

test('suspension blocks gated modules & quota writes; balanced GL journals & refunds balance to zero', () => {
  const suspendedSub: BusinessSubscriptionRow = {
    business_id: 'biz_susp',
    branch_id: 'main',
    plan_code: 'growth',
    status: 'SUSPENDED',
    billing_cycle: 'monthly',
    purchased_branches: 1,
    purchased_terminals: 2,
    purchased_employees: 0,
    trial_started_at: null,
    trial_ends_at: null,
    trial_plan_code: null,
    current_period_start: new Date(NOW_MS - 5 * DAY_MS).toISOString(),
    current_period_end: new Date(NOW_MS + 25 * DAY_MS).toISOString(),
    grace_ends_at: null,
    suspended_at: NOW_ISO,
    suspension_reason: 'Chargeback hold',
    suspended_by: 'admin_1',
    cancelled_at: null,
    cancel_at_period_end: 0,
    cancellation_reason: null,
    discount_code: null,
    discount_cycles_remaining: null,
    credit_balance_minor: 0,
    auto_renew: 1,
    last_invoice_id: null,
    last_evaluated_at: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };

  const ent = evaluateBusinessEntitlementsPure({
    businessId: 'biz_susp',
    subscription: suspendedSub,
    plans: samplePlans(),
    planEntitlements: samplePlanEntitlements(),
    verticalCaps: [],
    addonsCatalog: sampleAddons(),
    businessAddons: [],
    billingRules: sampleRules(0),
    usageMeters: null,
    nowMs: NOW_MS,
  });

  assert.equal(ent.is_suspended, true);
  assert.equal(ent.status, 'SUSPENDED');
  assert.equal(ent.effective_tier, 'free');
  assert.throws(() => assertModuleEntitled(ent, 'pos'), EntitlementError);
  assert.throws(() => assertFeatureGateEntitled(ent, 'daraja_stk_push'), EntitlementError);

  // Check balanced tenant & platform payment + refund journals
  const tenantPay = buildTenantSubscriptionJournalInput({
    businessId: 'biz_susp',
    invoice: {
      id: 'subinv_1',
      invoice_no: 'SUB-001',
      plan_code: 'growth',
      total_minor: 232_000,
      tax_minor: 32_000,
      payment_method: 'mpesa_stk',
      invoice_type: 'NEW_SUBSCRIPTION',
    },
    entryDate: '2025-06-01',
  });
  assert.ok(tenantPay);
  assert.equal(
    tenantPay.lines.reduce((s, l) => s + (l.debit_minor || 0), 0),
    tenantPay.lines.reduce((s, l) => s + (l.credit_minor || 0), 0)
  );

  const platformPay = buildPlatformSubscriptionJournalInput({
    invoice: {
      id: 'subinv_1',
      business_id: 'biz_susp',
      invoice_no: 'SUB-001',
      plan_code: 'growth',
      total_minor: 232_000,
      tax_minor: 32_000,
      payment_method: 'mpesa_stk',
      invoice_type: 'NEW_SUBSCRIPTION',
    },
    entryDate: '2025-06-01',
  });
  assert.ok(platformPay);
  assert.equal(
    platformPay.lines.reduce((s, l) => s + (l.debit_minor || 0), 0),
    platformPay.lines.reduce((s, l) => s + (l.credit_minor || 0), 0)
  );

  const tenantRefund = buildTenantSubscriptionRefundJournalInput({
    businessId: 'biz_susp',
    refundId: 'subref_1',
    invoiceNo: 'SUB-001',
    amountMinor: 116_000,
    taxMinor: 16_000,
    refundMethod: 'mpesa_b2c',
    reason: 'Partial credit',
    entryDate: '2025-06-02',
  });
  assert.ok(tenantRefund);
  assert.equal(
    tenantRefund.lines.reduce((s, l) => s + (l.debit_minor || 0), 0),
    tenantRefund.lines.reduce((s, l) => s + (l.credit_minor || 0), 0)
  );

  const platformRefund = buildPlatformSubscriptionRefundJournalInput({
    businessId: 'biz_susp',
    refundId: 'subref_1',
    invoiceNo: 'SUB-001',
    amountMinor: 116_000,
    taxMinor: 16_000,
    refundMethod: 'mpesa_b2c',
    reason: 'Partial credit',
    entryDate: '2025-06-02',
  });
  assert.ok(platformRefund);
  assert.equal(
    platformRefund.lines.reduce((s, l) => s + (l.debit_minor || 0), 0),
    platformRefund.lines.reduce((s, l) => s + (l.credit_minor || 0), 0)
  );
});
