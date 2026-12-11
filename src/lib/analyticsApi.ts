import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type { ComplianceStaffHeaders } from './complianceApi.ts';
import type {
  AnalyticsApiKeyRecord,
  AnalyticsScope,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastEntityType,
  ForecastRecord,
  ModelRegistryRecord,
  SkuStockSnapshot,
} from '../shared/analytics/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function analyticsRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  staffHeaders?: ComplianceStaffHeaders,
  idempotencyPrefix = 'anly'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (staffHeaders?.staffId) {
    headers['x-staff-id'] = staffHeaders.staffId;
  }
  if (staffHeaders?.staffRole) {
    headers['x-staff-role'] = staffHeaders.staffRole;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as unknown as T;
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
      horizon?: number;
      limit?: number;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<AnalyticsForecastsResponse> {
    const query = buildQuery({
      business_id: params.business_id,
      branch_id: params.branch_id,
      entity_type: params.entity_type,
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
