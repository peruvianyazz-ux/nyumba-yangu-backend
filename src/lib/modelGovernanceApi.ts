import { v2Request } from './v2Fetch.ts';
import type { ComplianceStaffHeaders } from './complianceApi.ts';
import type {
  ActiveModelMode,
  AnalyticFigureOverrideRecord,
  AnalyticFigureProvenanceRecord,
  ModelBacktestRunRecord,
  ModelDomain,
  ModelGovernancePolicyBundle,
  ModelGovernanceProfileRecord,
  ModelGovernanceRuleKey,
  ModelGovernanceRuleRecord,
  UpsertFigureProvenanceInput,
} from '../shared/modelGovernance/types.ts';

function buildQuery(
  params: Record<string, string | number | boolean | null | undefined>
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

async function mgRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  staffHeaders?: ComplianceStaffHeaders,
  idempotencyPrefix = 'mgov'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
    staffHeaders,
  });
}

export interface ModelGovernanceOverviewResponse {
  ok: true;
  business_id: string;
  as_of_date: string;
  policy: ModelGovernancePolicyBundle;
  rules: ModelGovernanceRuleRecord[];
  profiles: ModelGovernanceProfileRecord[];
  figures: AnalyticFigureProvenanceRecord[];
  overrides: AnalyticFigureOverrideRecord[];
  backtest_runs: ModelBacktestRunRecord[];
}

export interface ModelGovernanceFigureResponse {
  ok: true;
  business_id: string;
  figure_key: string;
  figure: AnalyticFigureProvenanceRecord | null;
  profile: ModelGovernanceProfileRecord | null;
  active_override: AnalyticFigureOverrideRecord | null;
  override_history: AnalyticFigureOverrideRecord[];
}

export interface RecordOverrideResponse {
  ok: true;
  business_id: string;
  override: AnalyticFigureOverrideRecord;
}

export interface RunBacktestResponse {
  ok: true;
  business_id?: string;
  eval_period_ym?: string;
  evaluated_models?: number;
  fallback_count?: number;
  runs?: Array<{
    run: ModelBacktestRunRecord;
    auto_fallback_triggered: boolean;
  }>;
  queued?: boolean;
  deduplicated?: boolean;
}

export const modelGovernanceApi = {
  getOverview(
    token: string | null | undefined,
    params: { business_id?: string; as_of_date?: string } = {},
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<ModelGovernanceOverviewResponse> {
    const query = buildQuery({
      business_id: params.business_id,
      as_of_date: params.as_of_date,
    });
    return mgRequest<ModelGovernanceOverviewResponse>(
      'GET',
      `/api/v2/model-governance/overview${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  getFigure(
    token: string | null | undefined,
    params: {
      business_id?: string;
      figure_key: string;
      branch_id?: string;
      domain?: ModelDomain;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<ModelGovernanceFigureResponse> {
    const query = buildQuery({
      business_id: params.business_id,
      figure_key: params.figure_key,
      branch_id: params.branch_id,
      domain: params.domain,
    });
    return mgRequest<ModelGovernanceFigureResponse>(
      'GET',
      `/api/v2/model-governance/figure${query}`,
      token,
      undefined,
      staffHeaders
    );
  },

  upsertFigures(
    token: string | null | undefined,
    payload: {
      business_id?: string;
      figures: UpsertFigureProvenanceInput[];
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; saved_count: number; figure_keys: string[]; updated_at: string }> {
    return mgRequest(
      'POST',
      '/api/v2/model-governance/figures/upsert',
      token,
      payload,
      staffHeaders,
      'mgov_fig'
    );
  },

  recordOverride(
    token: string | null | undefined,
    payload: {
      business_id?: string;
      branch_id?: string;
      domain: ModelDomain;
      figure_key: string;
      figure_label: string;
      original_value_text: string;
      override_value_text: string;
      override_value_minor?: number | null;
      reason: string;
      unit?: string;
      ci_lower_text?: string | null;
      ci_upper_text?: string | null;
      confidence_level_bps?: number | null;
      data_provenance?: unknown;
      model_id?: string | null;
      model_version?: string | null;
      baseline_model_id?: string | null;
      calculation_date?: string;
      training_window_start?: string;
      training_window_end?: string;
      validation_metrics?: Record<string, unknown>;
      known_limitations?: string[];
      inputs?: unknown[];
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<RecordOverrideResponse> {
    return mgRequest<RecordOverrideResponse>(
      'POST',
      '/api/v2/model-governance/overrides',
      token,
      payload,
      staffHeaders,
      'mgov_ovr'
    );
  },

  revertOverride(
    token: string | null | undefined,
    overrideId: string,
    payload: { business_id?: string; reason?: string } = {},
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; business_id: string; reverted_id: string; reverted_at: string }> {
    return mgRequest(
      'POST',
      `/api/v2/model-governance/overrides/${encodeURIComponent(overrideId)}/revert`,
      token,
      payload,
      staffHeaders,
      'mgov_rev'
    );
  },

  upsertRule(
    token: string | null | undefined,
    payload: {
      business_id?: string;
      branch_id?: string;
      rule_key: ModelGovernanceRuleKey;
      value_int: number;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      note?: string | null;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{ ok: true; business_id: string; rule: ModelGovernanceRuleRecord }> {
    return mgRequest(
      'POST',
      '/api/v2/model-governance/rules',
      token,
      payload,
      staffHeaders,
      'mgov_rule'
    );
  },

  toggleFallback(
    token: string | null | undefined,
    payload: {
      business_id?: string;
      domain: ModelDomain;
      model_id: string;
      model_version?: string;
      baseline_model_id?: string;
      active_model_mode: ActiveModelMode;
      reason: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<{
    ok: true;
    business_id: string;
    domain: ModelDomain;
    model_id: string;
    active_model_mode: ActiveModelMode;
    degradation_status: string;
    reason: string;
    updated_at: string;
  }> {
    return mgRequest(
      'POST',
      '/api/v2/model-governance/fallback/toggle',
      token,
      payload,
      staffHeaders,
      'mgov_fb'
    );
  },

  runBacktest(
    token: string | null | undefined,
    payload: {
      business_id?: string;
      branch_id?: string;
      eval_period_ym?: string;
      as_of_date?: string;
      async_job?: boolean;
    } = {},
    staffHeaders?: ComplianceStaffHeaders
  ): Promise<RunBacktestResponse> {
    return mgRequest<RunBacktestResponse>(
      'POST',
      '/api/v2/model-governance/backtest/run',
      token,
      payload,
      staffHeaders,
      'mgov_bt'
    );
  },
};
