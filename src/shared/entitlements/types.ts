import type {
  BusinessEntitlementSummary,
  BusinessFeatureGates,
  SignedOfflineLicense,
  VendorStaffMember,
  VendorSubscriptionOverride,
} from '../types.ts';

export type SubscriptionLifecycleStatus =
  | 'TRIAL'
  | 'ACTIVE'
  | 'GRACE_PERIOD'
  | 'SUSPENDED'
  | 'CANCELLED'
  | 'PAST_DUE'
  | 'DOWNGRADED';

export type BillingCycle = 'monthly' | 'annual';

export type EntitlementMetricKey =
  | 'skus_used'
  | 'branches_used'
  | 'terminals_used'
  | 'employees_used'
  | 'managers_used'
  | 'storage_bytes_used'
  | 'etims_submissions_month';

export type SubscriptionHistoryEventType =
  | 'TRIAL_STARTED'
  | 'SUBSCRIBED'
  | 'UPGRADED'
  | 'DOWNGRADED'
  | 'PRORATED'
  | 'SEATS_ADJUSTED'
  | 'ADDON_ACTIVATED'
  | 'ADDON_CANCELLED'
  | 'RENEWED'
  | 'GRACE_ENTERED'
  | 'SUSPENDED'
  | 'REACTIVATED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'DISCOUNT_APPLIED'
  | 'USAGE_METERED'
  | 'LICENSE_REFRESHED'
  | 'STAFF_PAUSED_BY_DOWNGRADE'
  | 'STAFF_RESTORED'
  | 'OVERRIDE_UPDATED';

export type SubscriptionInvoiceType =
  | 'NEW_SUBSCRIPTION'
  | 'RENEWAL'
  | 'UPGRADE_PRORATION'
  | 'DOWNGRADE_ADJUSTMENT'
  | 'SEAT_CHANGE'
  | 'ADDON_PURCHASE'
  | 'REACTIVATION';

export type SubscriptionInvoiceStatus =
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';

export interface SubscriptionPlanRow {
  id: string;
  plan_code: string;
  label: string;
  tagline: string | null;
  tier_rank: number;
  billing_currency: string;
  monthly_price_minor: number;
  annual_price_minor: number;
  per_branch_monthly_minor: number;
  per_branch_annual_minor: number;
  per_terminal_monthly_minor: number;
  per_terminal_annual_minor: number;
  per_employee_monthly_minor: number;
  per_employee_annual_minor: number;
  trial_days: number;
  grace_days: number;
  offline_grace_days: number;
  sync_interval_min: number;
  is_public: number | boolean;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface PlanEntitlementRow {
  id: string;
  plan_code: string;
  entitlement_key: string;
  value_type: 'boolean' | 'limit' | 'string' | 'json';
  bool_value: number | boolean | null;
  limit_value: number | null;
  text_value: string | null;
  effective_from: string;
  effective_to: string | null;
  active: number | boolean;
  updated_at: string;
}

export interface PlanVerticalSkuCapRow {
  id: string;
  plan_code: string;
  business_type: string;
  max_skus: number | null;
  effective_from: string;
  effective_to: string | null;
  active: number | boolean;
  updated_at: string;
}

export interface AddonGrantSpec {
  feature_flags?: Record<string, boolean | string>;
  allowance_deltas?: Record<string, number>;
  modules?: string[];
}

export interface SubscriptionAddonRow {
  id: string;
  addon_code: string;
  name: string;
  description: string | null;
  billing_unit: 'flat' | 'per_unit';
  monthly_price_minor: number;
  annual_price_minor: number;
  grants_json: string;
  min_plan_rank: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  updated_at: string;
}

export interface SubscriptionBillingRuleRow {
  id: string;
  rule_key:
    | 'SUBSCRIPTION_TAX_APPLICABLE_FLAG'
    | 'SUBSCRIPTION_TAX_TY_CD'
    | 'DEFAULT_TRIAL_DAYS'
    | 'DEFAULT_GRACE_DAYS'
    | 'PRORATION_MIN_CHARGE_MINOR'
    | 'AUTO_SUSPEND_AFTER_GRACE_FLAG'
    | 'MONTHLY_CYCLE_DAYS'
    | 'ANNUAL_CYCLE_DAYS';
  value_int: number | null;
  value_text: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  notes?: string | null;
  updated_at: string;
}

export interface TaxRateRuleRow {
  id: string;
  tax_ty_cd: string;
  rate_bps: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  note?: string | null;
  updated_at?: string;
}

export interface SubscriptionDiscountRow {
  id: string;
  code: string;
  business_id: string;
  name: string;
  discount_type: 'percentage' | 'fixed_minor';
  discount_bps: number;
  discount_minor: number;
  duration_cycles: number | null;
  max_redemptions: number | null;
  redemptions_count: number;
  applicable_plans_json: string | null;
  valid_from: string;
  valid_to: string | null;
  active: number | boolean;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  created_by?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface BusinessSubscriptionRow {
  business_id: string;
  branch_id: string;
  plan_code: string;
  status: SubscriptionLifecycleStatus;
  billing_cycle: BillingCycle;
  purchased_branches: number;
  purchased_terminals: number;
  purchased_employees: number;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  trial_plan_code: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  grace_ends_at: string | null;
  suspended_at: string | null;
  suspension_reason: string | null;
  suspended_by: string | null;
  cancelled_at: string | null;
  cancel_at_period_end: number | boolean;
  cancellation_reason: string | null;
  discount_code: string | null;
  discount_cycles_remaining: number | null;
  credit_balance_minor: number;
  auto_renew: number | boolean;
  last_invoice_id: string | null;
  last_evaluated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessSubscriptionAddonRow {
  id: string;
  business_id: string;
  branch_id: string;
  addon_code: string;
  quantity: number;
  status: 'ACTIVE' | 'GRACE_PERIOD' | 'CANCELLED' | 'EXPIRED' | 'SUSPENDED';
  source: 'addon_paid' | 'admin_override' | 'plan_included';
  billing_cycle: BillingCycle;
  unit_price_minor: number;
  started_at: string;
  expires_at: string | null;
  cancelled_at: string | null;
  override_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessUsageMetersRow {
  business_id: string;
  branch_id: string;
  skus_used: number;
  branches_used: number;
  terminals_used: number;
  employees_used: number;
  managers_used: number;
  storage_bytes_used: number;
  etims_submissions_month: number;
  etims_period_ym: string | null;
  last_metered_at: string;
  updated_at: string;
}

export interface SubscriptionInvoiceRow {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_no: string;
  invoice_type: SubscriptionInvoiceType;
  status: SubscriptionInvoiceStatus;
  plan_code: string;
  billing_cycle: BillingCycle;
  currency: string;
  subtotal_minor: number;
  proration_credit_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  refunded_minor: number;
  applied_credit_balance_minor: number;
  tax_rule_id: string | null;
  tax_rate_bps: number;
  discount_code: string | null;
  payment_method: string;
  external_ref: string | null;
  period_start: string | null;
  period_end: string | null;
  tenant_journal_id: string | null;
  platform_journal_id: string | null;
  idempotency_key: string;
  notes: string | null;
  paid_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionInvoiceLineRow {
  id: string;
  invoice_id: string;
  business_id: string;
  line_type:
    | 'PLAN_BASE'
    | 'EXTRA_BRANCHES'
    | 'EXTRA_TERMINALS'
    | 'EXTRA_EMPLOYEES'
    | 'ADDON'
    | 'PRORATION_CREDIT'
    | 'PRORATION_CHARGE'
    | 'DISCOUNT'
    | 'TAX'
    | 'CREDIT_BALANCE_APPLIED';
  item_code: string;
  description: string;
  quantity: number;
  unit_price_minor: number;
  proration_factor_bps: number;
  amount_minor: number;
  created_at: string;
}

export interface SubscriptionRefundRow {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_id: string;
  amount_minor: number;
  tax_minor: number;
  net_minor: number;
  refund_method: string;
  external_ref: string | null;
  reason: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  tenant_journal_id: string | null;
  platform_journal_id: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface SubscriptionHistoryRow {
  id: string;
  business_id: string;
  branch_id: string;
  event_type: SubscriptionHistoryEventType;
  plan_code: string;
  previous_plan_code: string | null;
  status_before: string | null;
  status_after: string | null;
  delta_minor: number;
  invoice_id: string | null;
  refund_id: string | null;
  journal_id: string | null;
  before_json: string | null;
  after_json: string | null;
  reason: string | null;
  actor_uid: string | null;
  idempotency_key: string | null;
  created_at: string;
}

export interface ActiveAddonSummary {
  addon_code: string;
  name: string;
  quantity: number;
  status: string;
  source: string;
  billing_cycle: BillingCycle;
  unit_price_minor: number;
  expires_at: string | null;
}

export interface ResolvedTaxPolicy {
  applicable: boolean;
  tax_ty_cd: string;
  rate_bps: number;
  tax_rule_id: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface EvaluatedPlanCatalogItem {
  plan_code: string;
  label: string;
  tagline: string;
  tier_rank: number;
  billing_currency: string;
  monthly_price_minor: number;
  annual_price_minor: number;
  per_branch_monthly_minor: number;
  per_branch_annual_minor: number;
  per_terminal_monthly_minor: number;
  per_terminal_annual_minor: number;
  per_employee_monthly_minor: number;
  per_employee_annual_minor: number;
  trial_days: number;
  grace_days: number;
  offline_grace_days: number;
  sync_interval_min: number;
  is_public: boolean;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  allowances: {
    max_skus: number | null;
    included_branches: number | null;
    max_branches: number | null;
    included_terminals: number | null;
    max_terminals: number | null;
    included_employees: number | null;
    max_employees: number | null;
    max_managers: number | null;
    storage_bytes: number | null;
    max_file_bytes: number | null;
  };
  feature_gates: BusinessFeatureGates;
  modules: Record<string, boolean>;
}

export interface EvaluatedBusinessEntitlements extends BusinessEntitlementSummary {
  evaluated_by: 'cloudflare_worker';
  evaluated_at: string;
  plan_code: string;
  plan_label: string;
  status: SubscriptionLifecycleStatus;
  billing_cycle: BillingCycle;
  is_suspended: boolean;
  suspended_at: string | null;
  suspension_reason: string | null;
  cancelled_at: string | null;
  cancel_at_period_end: boolean;
  cancellation_reason: string | null;
  credit_balance_minor: number;
  discount_code: string | null;
  included_branches: number | null;
  included_terminals: number | null;
  included_employees: number | null;
  purchased_branches: number;
  purchased_terminals: number;
  purchased_employees: number;
  storage_bytes_limit: number | null;
  max_file_bytes: number | null;
  storage_bytes_used: number;
  branches_used: number;
  terminals_used: number;
  employees_used: number;
  managers_used: number;
  etims_submissions_month: number;
  active_addons: ActiveAddonSummary[];
  modules: Record<string, boolean>;
  entitlements_map: Record<string, boolean | number | string | null>;
  sync_interval_min: number;
  offline_grace_days: number;
  pricing_snapshot: {
    monthly_price_minor: number;
    annual_price_minor: number;
    per_branch_monthly_minor: number;
    per_branch_annual_minor: number;
    per_terminal_monthly_minor: number;
    per_terminal_annual_minor: number;
    per_employee_monthly_minor: number;
    per_employee_annual_minor: number;
  };
  offline_license?: SignedOfflineLicense | null;
}

export interface ProrationBreakdown {
  is_prorated: boolean;
  remaining_ms: number;
  total_period_ms: number;
  proration_factor_bps: number;
  old_cycle_total_minor: number;
  new_cycle_total_minor: number;
  unused_credit_minor: number;
  new_period_charge_minor: number;
  net_proration_minor: number;
}

export interface QuoteLineItem {
  line_type: SubscriptionInvoiceLineRow['line_type'];
  item_code: string;
  description: string;
  quantity: number;
  unit_price_minor: number;
  proration_factor_bps: number;
  amount_minor: number;
}

export interface SubscriptionQuoteResult {
  business_id: string;
  invoice_type: SubscriptionInvoiceType;
  target_plan_code: string;
  target_plan_label: string;
  billing_cycle: BillingCycle;
  currency: string;
  extra_branches: number;
  extra_terminals: number;
  extra_employees: number;
  addons: Array<{ addon_code: string; name: string; quantity: number; amount_minor: number }>;
  proration: ProrationBreakdown;
  lines: QuoteLineItem[];
  subtotal_minor: number;
  proration_credit_minor: number;
  discount_code: string | null;
  discount_minor: number;
  applied_credit_balance_minor: number;
  credit_balance_remaining_minor: number;
  tax_policy: ResolvedTaxPolicy;
  tax_minor: number;
  total_due_minor: number;
  period_start: string;
  period_end: string;
  is_upgrade: boolean;
  is_downgrade: boolean;
}

export interface EntitlementEvaluationInput {
  businessId: string;
  username?: string | null;
  admin?: boolean | number | null;
  businessType?: string | null;
  subscription: BusinessSubscriptionRow | null;
  plans: readonly SubscriptionPlanRow[];
  planEntitlements: readonly PlanEntitlementRow[];
  verticalCaps: readonly PlanVerticalSkuCapRow[];
  addonsCatalog: readonly SubscriptionAddonRow[];
  businessAddons: readonly BusinessSubscriptionAddonRow[];
  billingRules: readonly SubscriptionBillingRuleRow[];
  usageMeters: BusinessUsageMetersRow | null;
  override?: VendorSubscriptionOverride | null;
  legacyTier?: unknown;
  legacyBilling?: string | null;
  legacyPaidUntil?: string | null;
  legacyTrialStartedAt?: string | null;
  legacyTrialEndsAt?: string | null;
  legacyEtimsEnabled?: boolean | number | null;
  legacyEtimsExpiresAt?: string | null;
  legacyEtimsSource?: string | null;
  legacyEtimsOverrideReason?: string | null;
  staff?: Array<Pick<VendorStaffMember, 'id' | 'role' | 'active' | 'status'>>;
  nowMs?: number;
}
