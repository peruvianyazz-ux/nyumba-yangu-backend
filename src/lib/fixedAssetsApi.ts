import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  DeferredTaxComputationResult,
  DepreciationMethod,
  FixedAssetCategoryRow,
  FixedAssetEntityRow,
  FixedAssetLocationRow,
  FixedAssetRuleRow,
  LeaseEntityRow,
  LeaseFrequency,
} from '../shared/fixedAssets/fixedAssetEngine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function faRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'fa'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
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
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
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

export interface LeaseScheduleLineRow {
  id: string;
  business_id: string;
  lease_id: string;
  seq: number;
  period_ym: string;
  due_date: string;
  opening_liability_minor: number;
  payment_minor: number;
  interest_minor: number;
  principal_minor: number;
  closing_liability_minor: number;
  rou_dep_minor: number;
  status: 'PENDING' | 'POSTED';
  payment_journal_id?: string | null;
  dep_journal_id?: string | null;
  posted_at?: string | null;
}

export interface FixedAssetDepreciationRunRow {
  id: string;
  period_ym: string;
  run_date: string;
  asset_count: number;
  total_depreciation_minor: number;
  triggered_by: string;
  created_at: string;
}

export interface FixedAssetEventRow {
  id: string;
  asset_id: string;
  event_type: string;
  event_date: string;
  amount_minor: number;
  carrying_before_minor: number;
  carrying_after_minor: number;
  gain_loss_minor: number;
  reserve_delta_minor: number;
  journal_id?: string | null;
  notes?: string | null;
}

export interface FixedAssetsOverviewResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  settings: {
    business_id: string;
    deferred_tax_enabled: boolean;
    revaluation_model_enabled: boolean;
    auto_monthly_dep_job: boolean;
  };
  rules: FixedAssetRuleRow[];
  categories: FixedAssetCategoryRow[];
  locations: FixedAssetLocationRow[];
  assets: FixedAssetEntityRow[];
  leases: LeaseEntityRow[];
  lease_schedule_lines: LeaseScheduleLineRow[];
  depreciation_runs: FixedAssetDepreciationRunRow[];
  recent_events: FixedAssetEventRow[];
  deferred_tax_preview: DeferredTaxComputationResult;
  deferred_tax_snapshots: Array<{
    id: string;
    period_ym: string;
    as_of_date: string;
    taxable_temp_diff_minor: number;
    deductible_temp_diff_minor: number;
    tax_rate_bps: number;
    dtl_minor: number;
    dta_minor: number;
    verification_status: string;
    journal_id?: string | null;
  }>;
}

export interface FixedAssetRegisterReportResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  horizon_months: number;
  register: Array<
    FixedAssetEntityRow & {
      category_label: string;
      location_label: string;
    }
  >;
  posted_depreciation_history: Array<{
    asset_id: string;
    period_ym: string;
    method: string;
    units_used: number;
    opening_nbv_minor: number;
    depreciation_minor: number;
    closing_nbv_minor: number;
    journal_id?: string | null;
  }>;
  projected_depreciation_schedule: Array<{
    asset_id: string;
    asset_code: string;
    asset_name: string;
    method: DepreciationMethod;
    period_ym: string;
    opening_nbv_minor: number;
    depreciation_minor: number;
    closing_nbv_minor: number;
  }>;
  leases: LeaseEntityRow[];
}

export const fixedAssetsApi = {
  getOverview(token: string, periodYm: string) {
    return faRequest<FixedAssetsOverviewResponse>(
      'GET',
      `/api/v2/fixed-assets/overview?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  upsertCategory(
    token: string,
    body: {
      code: string;
      name: string;
      default_method: DepreciationMethod;
      default_life_months: number;
      default_rb_rate_bps?: number;
      tax_allowance_rate_bps?: number;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    }
  ) {
    return faRequest<{ ok: boolean }>('POST', '/api/v2/fixed-assets/categories', token, body, 'facat');
  },

  upsertLocation(
    token: string,
    body: {
      code: string;
      name: string;
      branch_id?: string;
      custodian?: string;
    }
  ) {
    return faRequest<{ ok: boolean }>('POST', '/api/v2/fixed-assets/locations', token, body, 'faloc');
  },

  createAsset(
    token: string,
    body: {
      name: string;
      asset_code?: string;
      serial_no?: string;
      asset_category: string;
      category_id?: string;
      location_id?: string;
      branch_id?: string;
      purchase_date: string;
      in_service_date?: string;
      depreciation_method: DepreciationMethod;
      reducing_balance_rate_bps?: number;
      total_estimated_units?: number;
      useful_life_months: number;
      cost_minor: number;
      salvage_value_minor: number;
      tax_wdv_minor?: number;
      funding_account: string;
    }
  ) {
    return faRequest<{ ok: boolean; asset_id: string; journal_id: string }>(
      'POST',
      '/api/v2/fixed-assets/assets',
      token,
      body,
      'fa_acq'
    );
  },

  revalueAsset(
    token: string,
    assetId: string,
    body: {
      reval_date: string;
      fair_value_minor: number;
      reason?: string;
    }
  ) {
    return faRequest<{ ok: boolean; delta_minor: number; journal_id: string | null }>(
      'POST',
      `/api/v2/fixed-assets/assets/${encodeURIComponent(assetId)}/revalue`,
      token,
      body,
      'fa_rev'
    );
  },

  impairAsset(
    token: string,
    assetId: string,
    body: {
      test_date: string;
      fair_value_less_costs_minor?: number;
      value_in_use_minor?: number;
      recoverable_amount_minor?: number;
      allow_reversal?: boolean;
      notes?: string;
    }
  ) {
    return faRequest<{ ok: boolean; outcome: string; impairment_loss_delta_minor: number }>(
      'POST',
      `/api/v2/fixed-assets/assets/${encodeURIComponent(assetId)}/impair`,
      token,
      body,
      'fa_imp'
    );
  },

  disposeAsset(
    token: string,
    assetId: string,
    body: {
      disposal_date: string;
      proceeds_minor: number;
      proceeds_account_code: string;
      notes?: string;
    }
  ) {
    return faRequest<{ ok: boolean; gain_loss_minor: number; journal_id: string }>(
      'POST',
      `/api/v2/fixed-assets/assets/${encodeURIComponent(assetId)}/dispose`,
      token,
      body,
      'fa_disp'
    );
  },

  runDepreciation(
    token: string,
    body: {
      period_ym: string;
      mode: 'immediate' | 'enqueue';
      units_by_asset?: Record<string, number>;
    }
  ) {
    return faRequest<{
      ok: boolean;
      mode: string;
      posted_count?: number;
      total_depreciation_minor?: number;
      job?: { id: string };
    }>('POST', '/api/v2/fixed-assets/depreciation/run', token, body, 'fa_dep');
  },

  createLease(
    token: string,
    body: {
      lease_code?: string;
      lessor_name: string;
      asset_description: string;
      branch_id?: string;
      location_id?: string;
      start_date: string;
      term_months: number;
      payment_frequency: LeaseFrequency;
      payment_minor: number;
      discount_rate_bps: number;
      initial_direct_costs_minor?: number;
    }
  ) {
    return faRequest<{ ok: boolean; lease_id: string; lease_code: string }>(
      'POST',
      '/api/v2/fixed-assets/leases',
      token,
      body,
      'fa_lse'
    );
  },

  postLeasePeriod(
    token: string,
    leaseId: string,
    body: { line_id?: string; cash_account_code?: string }
  ) {
    return faRequest<{ ok: boolean; seq: number; closing_liability_minor: number }>(
      'POST',
      `/api/v2/fixed-assets/leases/${encodeURIComponent(leaseId)}/post-period`,
      token,
      body,
      'fa_lse_post'
    );
  },

  updateSettings(
    token: string,
    body: {
      deferred_tax_enabled?: boolean;
      revaluation_model_enabled?: boolean;
      auto_monthly_dep_job?: boolean;
    }
  ) {
    return faRequest<{ ok: boolean }>('POST', '/api/v2/fixed-assets/settings', token, body, 'fa_set');
  },

  upsertRule(
    token: string,
    body: {
      id?: string;
      rule_code: string;
      rule_name?: string;
      numeric_value: number;
      effective_from: string;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      note?: string;
    }
  ) {
    return faRequest<{ ok: boolean }>('POST', '/api/v2/fixed-assets/rules', token, body, 'fa_rule');
  },

  computeDeferredTax(
    token: string,
    body: { period_ym: string; post_journal?: boolean }
  ) {
    return faRequest<{ ok: boolean; dtl_minor: number; dta_minor: number }>(
      'POST',
      '/api/v2/fixed-assets/deferred-tax/compute',
      token,
      body,
      'fa_dtax'
    );
  },

  getRegisterReport(token: string, periodYm: string, horizonMonths = 12) {
    return faRequest<FixedAssetRegisterReportResponse>(
      'GET',
      `/api/v2/fixed-assets/reports/register?period_ym=${encodeURIComponent(periodYm)}&horizon_months=${horizonMonths}`,
      token
    );
  },
};
