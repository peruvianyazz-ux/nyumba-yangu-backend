import { v2Request } from './v2Fetch.ts';
import type { ComplianceStaffHeaders } from './complianceApi.ts';
import type {
  ConfidenceLevel,
  DataUsedEvidence,
  PricingAnalyticsRuleKey,
  PricingAnalyticsRuleRecord,
  PricingCustomerDatasetInput,
  PricingDecisionRecord,
  PricingSuggestionType,
  SkuBundleRecord,
} from '../shared/pricingCustomerAnalytics/types.ts';

function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

export interface PricingAnalyticsInputsResponse {
  ok: true;
  business_id: string;
  branch_id: string;
  rules: PricingAnalyticsRuleRecord[];
  dataset: PricingCustomerDatasetInput;
  bundles: SkuBundleRecord[];
  recent_decisions: PricingDecisionRecord[];
}

export interface PricingAnalyticsRefreshResponse {
  ok: true;
  business_id: string;
  pos_sales_processed: number;
  commerce_orders_processed: number;
  price_buckets_updated: number;
  basket_pairs_updated: number;
  customers_updated: number;
  refreshed_at: string;
}

export interface PricingAnalyticsDecisionPayload {
  business_id?: string;
  branch_id?: string;
  suggestion_type: PricingSuggestionType;
  target_id: string;
  target_label: string;
  action_taken: 'APPLIED' | 'DISMISSED';
  previous_value: Record<string, unknown>;
  applied_value: Record<string, unknown>;
  data_used: DataUsedEvidence;
  confidence_level: ConfidenceLevel;
  note?: string;
}

export interface PricingAnalyticsDecisionResponse {
  ok: true;
  replayed?: boolean;
  decision: PricingDecisionRecord;
  bundle?: SkuBundleRecord | null;
  updated_sku?: {
    sku_id: string;
    sell_price_minor: number;
  } | null;
}

export const pricingAnalyticsApi = {
  getInputs(
    token: string | null | undefined,
    params: {
      business_id?: string;
      branch_id?: string;
      from_date?: string;
      to_date?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<PricingAnalyticsInputsResponse> {
    const q = buildQuery(params);
    return v2Request<PricingAnalyticsInputsResponse>({
      method: 'GET',
      path: `/api/v2/pricing-analytics/inputs${q}`,
      token,
      staffHeaders,
    });
  },

  refreshRollups(
    token: string | null | undefined,
    body: { business_id?: string; max_tx?: number },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<PricingAnalyticsRefreshResponse> {
    return v2Request<PricingAnalyticsRefreshResponse>({
      method: 'POST',
      path: '/api/v2/pricing-analytics/refresh',
      token,
      body,
      idempotencyPrefix: 'paref',
      staffHeaders,
    });
  },

  upsertRule(
    token: string | null | undefined,
    body: {
      business_id?: string;
      branch_id?: string;
      rule_key: PricingAnalyticsRuleKey;
      value_int: number;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      note?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; rule: PricingAnalyticsRuleRecord; rules: PricingAnalyticsRuleRecord[] }> {
    return v2Request({
      method: 'POST',
      path: '/api/v2/pricing-analytics/rules',
      token,
      body,
      idempotencyPrefix: 'parul',
      staffHeaders,
    });
  },

  recordHumanDecision(
    token: string | null | undefined,
    body: PricingAnalyticsDecisionPayload,
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<PricingAnalyticsDecisionResponse> {
    return v2Request<PricingAnalyticsDecisionResponse>({
      method: 'POST',
      path: '/api/v2/pricing-analytics/decisions',
      token,
      body,
      idempotencyPrefix: 'padec',
      staffHeaders,
    });
  },
};
