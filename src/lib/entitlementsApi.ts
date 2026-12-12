import type {
  BillingCycle,
  BusinessUsageMetersRow,
  EntitlementMetricKey,
  EvaluatedBusinessEntitlements,
  EvaluatedPlanCatalogItem,
  ResolvedTaxPolicy,
  SubscriptionAddonRow,
  SubscriptionDiscountRow,
  SubscriptionHistoryRow,
  SubscriptionInvoiceLineRow,
  SubscriptionInvoiceRow,
  SubscriptionQuoteResult,
  SubscriptionRefundRow,
} from '../shared/entitlements/types.ts';
import type { BusinessFeatureGates, SignedOfflineLicense } from '../shared/types.ts';
import { v2Request, type StaffActorHeadersInput } from './v2Fetch.ts';

export interface EntitlementsActorContext {
  token?: string | null;
  staffHeaders?: StaffActorHeadersInput;
  businessId?: string;
}

export interface EntitlementsCatalogResponse {
  ok: boolean;
  business_id: string;
  as_of_date: string;
  business_type: string;
  plans: EvaluatedPlanCatalogItem[];
  addons: SubscriptionAddonRow[];
  tax_policy: ResolvedTaxPolicy;
}

export interface EntitlementsMeResponse {
  ok: boolean;
  business_id: string;
  entitlements: EvaluatedBusinessEntitlements;
}

export interface EntitlementCheckResponse {
  ok: boolean;
  allowed: boolean;
  business_id?: string;
  plan_code?: string;
  status?: string;
  error?: { code: string; message: string };
  details?: Record<string, unknown>;
  entitlements?: EvaluatedBusinessEntitlements;
}

export interface UsageSnapshotResponse {
  ok: boolean;
  business_id: string;
  usage: {
    skus_used: number;
    branches_used: number;
    terminals_used: number;
    employees_used: number;
    managers_used: number;
    storage_bytes_used: number;
    etims_submissions_month: number;
  };
  limits: {
    max_skus: number | null;
    max_branches: number | null;
    max_terminals: number | null;
    max_employees: number | null;
    max_managers: number | null;
    storage_bytes_limit: number | null;
  };
  events: Array<{
    id: string;
    metric_key: string;
    delta: number;
    after_value: number;
    source: string;
    reference_id: string | null;
    created_at: string;
  }>;
}

export async function getEntitlementsCatalog(
  ctx: EntitlementsActorContext,
  params?: { business_type?: string; as_of_date?: string }
): Promise<EntitlementsCatalogResponse> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  if (params?.business_type) qs.set('business_type', params.business_type);
  if (params?.as_of_date) qs.set('as_of_date', params.as_of_date);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request<EntitlementsCatalogResponse>({
    method: 'GET',
    path: `/api/v2/entitlements/catalog${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function getMyEntitlements(
  ctx: EntitlementsActorContext
): Promise<EntitlementsMeResponse> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request<EntitlementsMeResponse>({
    method: 'GET',
    path: `/api/v2/entitlements/me${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function checkEntitlement(
  ctx: EntitlementsActorContext,
  input: {
    module?: string;
    gate?: keyof BusinessFeatureGates;
    metric_key?: EntitlementMetricKey;
    projected_total?: number;
  }
): Promise<EntitlementCheckResponse> {
  return v2Request<EntitlementCheckResponse>({
    method: 'POST',
    path: '/api/v2/entitlements/check',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entchk',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function getUsageSnapshot(
  ctx: EntitlementsActorContext
): Promise<UsageSnapshotResponse> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request<UsageSnapshotResponse>({
    method: 'GET',
    path: `/api/v2/entitlements/usage${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function refreshUsageMeters(
  ctx: EntitlementsActorContext
): Promise<{
  ok: boolean;
  business_id: string;
  meters: BusinessUsageMetersRow;
  entitlements: EvaluatedBusinessEntitlements;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/usage/refresh',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'usgref',
    body: ctx.businessId ? { business_id: ctx.businessId } : {},
  });
}

export async function meterUsageDelta(
  ctx: EntitlementsActorContext,
  input: {
    metric_key: EntitlementMetricKey;
    delta: number;
    source?: string;
    reference_id?: string;
    enforce?: boolean;
  }
): Promise<{
  ok: boolean;
  metric_key: EntitlementMetricKey;
  new_value: number;
  meters: BusinessUsageMetersRow;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/usage/meter',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'usgmtr',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function previewSubscriptionQuote(
  ctx: EntitlementsActorContext,
  input: {
    plan_code: string;
    billing_cycle: BillingCycle;
    extra_branches?: number;
    extra_terminals?: number;
    extra_employees?: number;
    addons?: Array<{ addon_code: string; quantity?: number }>;
    discount_code?: string | null;
    apply_credit_balance?: boolean;
    invoice_type?: SubscriptionInvoiceRow['invoice_type'];
  }
): Promise<{ ok: boolean; business_id: string; quote: SubscriptionQuoteResult }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/quote',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entqte',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function startEntitlementsTrial(
  ctx: EntitlementsActorContext,
  input?: { plan_code?: string; trial_days?: number }
): Promise<{
  ok: boolean;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/trial/start',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'enttrl',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...(input || {}),
    },
  });
}

export async function subscribeOrChangePlan(
  ctx: EntitlementsActorContext,
  input: {
    plan_code: string;
    billing_cycle: BillingCycle;
    extra_branches?: number;
    extra_terminals?: number;
    extra_employees?: number;
    addons?: Array<{ addon_code: string; quantity?: number }>;
    discount_code?: string | null;
    payment_method?: string;
    external_ref?: string;
    notes?: string;
    apply_credit_balance?: boolean;
    invoice_type?: SubscriptionInvoiceRow['invoice_type'];
  }
): Promise<{
  ok: boolean;
  quote: SubscriptionQuoteResult;
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/subscribe',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entsub',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function adjustSubscriptionSeats(
  ctx: EntitlementsActorContext,
  input: {
    extra_branches: number;
    extra_terminals: number;
    extra_employees: number;
    payment_method?: string;
    external_ref?: string;
    apply_credit_balance?: boolean;
  }
): Promise<{
  ok: boolean;
  quote: SubscriptionQuoteResult;
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/seats',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entseat',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function manageSubscriptionAddon(
  ctx: EntitlementsActorContext,
  input: {
    action: 'activate' | 'cancel';
    addon_code: string;
    quantity?: number;
    billing_cycle?: BillingCycle;
    payment_method?: string;
    external_ref?: string;
  }
): Promise<{
  ok: boolean;
  addon_code: string;
  action: 'activate' | 'cancel';
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/addons',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entadd',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function reactivateSubscription(
  ctx: EntitlementsActorContext,
  input?: {
    plan_code?: string;
    billing_cycle?: BillingCycle;
    payment_method?: string;
    external_ref?: string;
  }
): Promise<{
  ok: boolean;
  invoice: SubscriptionInvoiceRow | null;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/reactivate',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entreact',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...(input || {}),
    },
  });
}

export async function cancelSubscription(
  ctx: EntitlementsActorContext,
  input: { immediate?: boolean; reason?: string }
): Promise<{
  ok: boolean;
  immediate: boolean;
  entitlements: EvaluatedBusinessEntitlements;
  license: SignedOfflineLicense;
  staff_transition: { pausedIds: string[]; restoredIds: string[] };
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/cancel',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entcan',
    body: {
      ...(ctx.businessId ? { business_id: ctx.businessId } : {}),
      ...input,
    },
  });
}

export async function refreshEntitlementsOfflineLicense(
  ctx: EntitlementsActorContext
): Promise<{
  ok: boolean;
  business_id: string;
  license: SignedOfflineLicense;
  entitlements: EvaluatedBusinessEntitlements;
  server_now_ms: number;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/offline-license/refresh',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entlic',
    body: ctx.businessId ? { business_id: ctx.businessId } : {},
  });
}

export async function listSubscriptionInvoices(
  ctx: EntitlementsActorContext,
  limit = 50
): Promise<{
  ok: boolean;
  business_id: string;
  invoices: Array<SubscriptionInvoiceRow & { lines?: SubscriptionInvoiceLineRow[] }>;
  lines?: SubscriptionInvoiceLineRow[];
  refunds: SubscriptionRefundRow[];
}> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  qs.set('limit', String(limit));
  return v2Request({
    method: 'GET',
    path: `/api/v2/entitlements/invoices?${qs.toString()}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function listSubscriptionHistory(
  ctx: EntitlementsActorContext,
  limit = 100
): Promise<{
  ok: boolean;
  business_id: string;
  history: SubscriptionHistoryRow[];
}> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  qs.set('limit', String(limit));
  return v2Request({
    method: 'GET',
    path: `/api/v2/entitlements/history?${qs.toString()}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

export async function listAvailableDiscounts(
  ctx: EntitlementsActorContext
): Promise<{
  ok: boolean;
  business_id: string;
  discounts: SubscriptionDiscountRow[];
}> {
  const qs = new URLSearchParams();
  if (ctx.businessId) qs.set('business_id', ctx.businessId);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return v2Request({
    method: 'GET',
    path: `/api/v2/entitlements/discounts${query}`,
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
  });
}

// Admin Operations

export async function adminSuspendSubscription(
  ctx: EntitlementsActorContext,
  input: { business_id: string; reason: string }
): Promise<{ ok: boolean; business_id: string; entitlements: EvaluatedBusinessEntitlements }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/suspend',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entsusp',
    body: input,
  });
}

export async function adminEnterGracePeriod(
  ctx: EntitlementsActorContext,
  input: { business_id: string; grace_days?: number; reason?: string }
): Promise<{
  ok: boolean;
  business_id: string;
  grace_ends_at: string;
  entitlements: EvaluatedBusinessEntitlements;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/grace',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entgrc',
    body: input,
  });
}

export async function adminIssueRefund(
  ctx: EntitlementsActorContext,
  input: {
    business_id: string;
    invoice_id: string;
    amount_minor: number;
    refund_method?: string;
    reason: string;
    external_ref?: string;
  }
): Promise<{ ok: boolean; refund: SubscriptionRefundRow; invoice_status: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/entitlements/refund',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'entref',
    body: input,
  });
}

export async function adminUpsertPlan(
  ctx: EntitlementsActorContext,
  input: {
    plan_code: string;
    label: string;
    tagline?: string;
    tier_rank: number;
    monthly_price_minor: number;
    annual_price_minor: number;
    per_branch_monthly_minor: number;
    per_branch_annual_minor: number;
    per_terminal_monthly_minor: number;
    per_terminal_annual_minor: number;
    per_employee_monthly_minor: number;
    per_employee_annual_minor: number;
    trial_days?: number;
    grace_days?: number;
    offline_grace_days?: number;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    entitlements?: Array<{
      entitlement_key: string;
      value_type: 'boolean' | 'limit' | 'string' | 'json';
      bool_value?: boolean | number | null;
      limit_value?: number | null;
      text_value?: string | null;
      effective_from?: string;
    }>;
    vertical_caps?: Array<{
      business_type: string;
      max_skus: number | null;
      effective_from?: string;
    }>;
  }
): Promise<{ ok: boolean; plan_code: string; effective_from: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/admin/entitlements/plans',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'admpln',
    body: input,
  });
}

export async function adminUpsertAddon(
  ctx: EntitlementsActorContext,
  input: {
    addon_code: string;
    name: string;
    description?: string;
    billing_unit?: 'flat' | 'per_unit';
    monthly_price_minor: number;
    annual_price_minor: number;
    grants_json?: string;
    min_plan_rank?: number;
    effective_from?: string;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    active?: boolean;
  }
): Promise<{ ok: boolean; addon_code: string; effective_from: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/admin/entitlements/addons',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'admadd',
    body: input,
  });
}

export async function adminUpsertDiscount(
  ctx: EntitlementsActorContext,
  input: {
    code: string;
    name: string;
    business_id?: string;
    discount_type: 'percentage' | 'fixed_minor';
    discount_bps?: number;
    discount_minor?: number;
    duration_cycles?: number | null;
    max_redemptions?: number | null;
    applicable_plans?: string[] | null;
    valid_from?: string;
    valid_to?: string | null;
    active?: boolean;
  }
): Promise<{ ok: boolean; id: string; code: string; discount_type: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/admin/entitlements/discounts',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'admdsc',
    body: input,
  });
}

export async function adminUpsertBillingRule(
  ctx: EntitlementsActorContext,
  input: {
    rule_key: string;
    value_int?: number | null;
    value_text?: string | null;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    notes?: string;
  }
): Promise<{ ok: boolean; rule_key: string; effective_from: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/admin/entitlements/tax-rules',
    token: ctx.token,
    staffHeaders: ctx.staffHeaders,
    idempotencyPrefix: 'admrul',
    body: input,
  });
}
