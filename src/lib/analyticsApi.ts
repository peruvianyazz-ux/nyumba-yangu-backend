import { v2Request } from './v2Fetch.ts';
import type { ComplianceStaffHeaders } from './complianceApi.ts';
import type {
  AnalyticsApiKeyRecord,
  AnalyticsScope,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastCalendarRuleRecord,
  ForecastEntityType,
  ForecastGranularity,
  ForecastRecord,
  ModelRegistryRecord,
  SkuStockSnapshot,
} from '../shared/analytics/types.ts';

async function analyticsRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  staffHeaders?: ComplianceStaffHeaders,
  idempotencyPrefix = 'anly'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix: idempotencyPrefix || 'anly',
    staffHeaders,
  });
}

export interface AnalyticsAggregatesResponse {
  ok: true;
  business_id: string;
  branch_id: string | null;
  from_date: string;
  to_date: string;
  daily_sku_branch_summary: DailySkuBranchSummaryRow[];
  daily_category_summary: DailyCategorySummaryRow[];
  daily_cash_summary: DailyCashSummaryRow[];
  stock_levels?: SkuStockSnapshot[];
}

export interface AnalyticsForecastsResponse {
  ok: true;
  business_id: string;
  forecasts: ForecastRecord[];
  models: ModelRegistryRecord[];
}

export interface AnalyticsModelsResponse {
  ok: true;
  business_id: string;
  models: ModelRegistryRecord[];
}

export interface AnalyticsRefreshResponse {
  ok: true;
  business_id: string;
  from_date: string;
  to_date: string;
  jobs_processed: number;
  events_backfilled: number;
  refreshed_at: string;
}

export interface AnalyticsApiKeysResponse {
  ok: true;
  business_id: string;
  api_keys: AnalyticsApiKeyRecord[];
}

export interface CreateAnalyticsApiKeyResponse {
  ok: true;
  api_key: AnalyticsApiKeyRecord;
  plaintext_token?: string;
}

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

export const analyticsApi = {
  getAggregates(
    token: string | null | undefined,
    params: {
      business_id?: string;
      branch_id?: string;
      from_date?: string;
      to_date?: string;
      limit?: number;
      include_stock?: boolean;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsAggregatesResponse> {
    const query = buildQuery({
      business_id: params.business_id,
      branch_id: params.branch_id,
      from_date: params.from_date,
      to_date: params.to_date,
      limit: params.limit,
      include_stock: params.include_stock ? 1 : undefined,
    });
    return analyticsRequest<AnalyticsAggregatesResponse>(
      'GET',
      `/api/v2/analytics/aggregates${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  getForecasts(
    token: string | null | undefined,
    params: {
      business_id?: string;
      branch_id?: string;
      entity_type?: ForecastEntityType;
      granularity?: ForecastGranularity;
      horizon?: number;
      limit?: number;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsForecastsResponse> {
    const query = buildQuery({
      business_id: params.business_id,
      branch_id: params.branch_id,
      entity_type: params.entity_type,
      granularity: params.granularity,
      horizon: params.horizon,
      limit: params.limit,
    });
    return analyticsRequest<AnalyticsForecastsResponse>(
      'GET',
      `/api/v2/analytics/forecasts${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  listCalendarRules(
    token: string | null | undefined,
    params?: { business_id?: string; event_type?: string },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; business_id: string; calendar_rules: ForecastCalendarRuleRecord[] }> {
    const query = buildQuery({
      business_id: params?.business_id,
      event_type: params?.event_type,
    });
    return analyticsRequest<{
      ok: true;
      business_id: string;
      calendar_rules: ForecastCalendarRuleRecord[];
    }>('GET', `/api/v2/analytics/calendar-rules${query}`, token, undefined, staffHeaders);
  },

  upsertCalendarRule(
    token: string | null | undefined,
    body: {
      business_id?: string;
      branch_id?: string;
      event_type: 'public_holiday' | 'school_term' | 'month_end';
      name: string;
      effective_from: string;
      effective_to?: string | null;
      weight?: number;
      verification_status?: 'NEEDS_VERIFICATION' | 'VERIFIED';
      notes?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; rule: ForecastCalendarRuleRecord }> {
    return analyticsRequest<{ ok: true; rule: ForecastCalendarRuleRecord }>(
      'POST',
      '/api/v2/analytics/calendar-rules',
      token,
      body,
      staffHeaders,
      'anly_cal'
    );
  },

  getModels(
    token: string | null | undefined,
    businessId?: string,
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsModelsResponse> {
    const query = buildQuery({ business_id: businessId });
    return analyticsRequest<AnalyticsModelsResponse>(
      'GET',
      `/api/v2/analytics/models${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  refreshAggregates(
    token: string | null | undefined,
    body: {
      business_id?: string;
      from_date?: string;
      to_date?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsRefreshResponse> {
    return analyticsRequest<AnalyticsRefreshResponse>(
      'POST',
      '/api/v2/analytics/refresh',
      token,
      body,
      staffHeaders,
      'anly_ref'
    );
  },

  listApiKeys(
    token: string | null | undefined,
    params?: { business_id?: string; scope?: 'all' | 'business' },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsApiKeysResponse> {
    const query = buildQuery({
      business_id: params?.business_id,
      scope: params?.scope,
    });
    return analyticsRequest<AnalyticsApiKeysResponse>(
      'GET',
      `/api/v2/analytics/api-keys${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  createApiKey(
    token: string | null | undefined,
    body: {
      business_id?: string;
      branch_id?: string | null;
      name: string;
      scopes: AnalyticsScope[];
      expires_in_days?: number;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<CreateAnalyticsApiKeyResponse> {
    return analyticsRequest<CreateAnalyticsApiKeyResponse>(
      'POST',
      '/api/v2/analytics/api-keys',
      token,
      body,
      staffHeaders,
      'anly_key'
    );
  },

  revokeApiKey(
    token: string | null | undefined,
    keyId: string,
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; id: string; revoked_at: string }> {
    return analyticsRequest<{ ok: true; id: string; revoked_at: string }>(
      'POST',
      `/api/v2/analytics/api-keys/${encodeURIComponent(keyId)}/revoke`,
      token,
      {},
      staffHeaders,
      'anly_rev'
    );
  },
};
