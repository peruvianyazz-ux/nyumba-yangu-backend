import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  CashFlowMethod,
  CompareMode,
  EntityAccountingPolicyRecord,
  ReportingFramework,
  ReportingPackageResult,
  ReportingPolicyRuleRecord,
  VerificationStatus,
} from '../shared/reporting/statementsAndRatios.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function reportingRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'rep'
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

export interface ReportingEntityMeta {
  id: string;
  legal_name: string;
  kra_pin?: string | null;
  tax_regime?: string | null;
  presentation_currency?: string;
  is_default: number;
  verification_status: VerificationStatus;
}

export interface ReportingBranchMeta {
  id: string;
  legal_entity_id: string;
  code: string;
  name: string;
  is_default: number;
  active: number;
}

export interface ReportingStatementsResponse {
  ok: boolean;
  max_range_months: number;
  entities: ReportingEntityMeta[];
  branches: ReportingBranchMeta[];
  policies: EntityAccountingPolicyRecord[];
  rules: ReportingPolicyRuleRecord[];
  report: ReportingPackageResult;
}

export interface ReportingDrilldownRow {
  line_id: string;
  journal_id: string;
  account_code: string;
  account_name: string | null;
  branch_id: string;
  debit_minor: number;
  credit_minor: number;
  line_memo: string | null;
  entry_date: string;
  period_ym: string;
  source_type: string;
  source_id: string | null;
  journal_memo: string | null;
  entry_kind: string;
  legal_entity_id: string | null;
}

export interface ReportingDrilldownResponse {
  ok: boolean;
  account_codes: string[];
  from_period_ym: string;
  to_period_ym: string;
  cumulative: boolean;
  rows: ReportingDrilldownRow[];
  limit: number;
  offset: number;
}

export interface JournalFullDetailResponse {
  ok: boolean;
  entry: {
    id: string;
    entry_date: string;
    period_ym: string;
    source_type: string;
    source_id: string | null;
    memo: string | null;
    entry_kind: string;
    total_debit_minor: number;
    total_credit_minor: number;
  };
  lines: Array<{
    id: string;
    account_code: string;
    account_name?: string;
    branch_id: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string | null;
  }>;
}

export const reportingApi = {
  getStatements(
    params: {
      from_period_ym: string;
      to_period_ym: string;
      compare_mode: CompareMode;
      legal_entity_id?: string | null;
      branch_id?: string | null;
      framework_override?: ReportingFramework | null;
      ifrs18_preview?: boolean | null;
      period_days?: number | null;
    },
    token?: string | null
  ): Promise<ReportingStatementsResponse> {
    const q = new URLSearchParams({
      from_period_ym: params.from_period_ym,
      to_period_ym: params.to_period_ym,
      compare_mode: params.compare_mode,
    });
    if (params.legal_entity_id) q.set('legal_entity_id', params.legal_entity_id);
    if (params.branch_id) q.set('branch_id', params.branch_id);
    if (params.framework_override) q.set('framework_override', params.framework_override);
    if (params.ifrs18_preview === true) q.set('ifrs18_preview', '1');
    if (params.ifrs18_preview === false) q.set('ifrs18_preview', '0');
    if (params.period_days && params.period_days > 0) {
      q.set('period_days', String(params.period_days));
    }
    return reportingRequest('GET', `/api/v2/reporting/statements?${q.toString()}`, token);
  },

  savePolicy(
    payload: {
      id?: string;
      legal_entity_id: string;
      reporting_framework: ReportingFramework;
      ifrs18_preview_enabled: boolean;
      ifrs18_effective_from: string;
      fiscal_year_start_month: number;
      presentation_currency: string;
      cash_flow_default_method: CashFlowMethod;
      include_comparatives: boolean;
      effective_from: string;
      effective_to?: string | null;
      verification_status: VerificationStatus;
      notes?: string | null;
    },
    token?: string | null
  ): Promise<{ ok: boolean; policy_id: string; legal_entity_id: string }> {
    return reportingRequest('POST', '/api/v2/reporting/policies', token, payload, 'pol');
  },

  saveRule(
    payload: {
      id?: string;
      legal_entity_id?: string | null;
      rule_code: string;
      rule_value_text?: string | null;
      rule_value_bps?: number | null;
      rule_value_int?: number | null;
      rule_json?: string | null;
      effective_from: string;
      effective_to?: string | null;
      verification_status: VerificationStatus;
      description?: string | null;
    },
    token?: string | null
  ): Promise<{ ok: boolean; rule_id: string; rule_code: string }> {
    return reportingRequest('POST', '/api/v2/reporting/rules', token, payload, 'rpr');
  },

  saveNoteDisclosure(
    payload: {
      legal_entity_id: string;
      period_ym: string;
      note_code: string;
      title: string;
      framework: ReportingFramework;
      narrative: string;
      verification_status: VerificationStatus;
    },
    token?: string | null
  ): Promise<{ ok: boolean; note_code: string; period_ym: string }> {
    return reportingRequest('POST', '/api/v2/reporting/notes', token, payload, 'note');
  },

  getDrilldown(
    params: {
      account_codes: string[];
      from_period_ym: string;
      to_period_ym: string;
      cumulative?: boolean;
      legal_entity_id?: string | null;
      branch_id?: string | null;
      limit?: number;
      offset?: number;
    },
    token?: string | null
  ): Promise<ReportingDrilldownResponse> {
    const q = new URLSearchParams({
      account_codes: params.account_codes.join(','),
      from_period_ym: params.from_period_ym,
      to_period_ym: params.to_period_ym,
      cumulative: params.cumulative ? '1' : '0',
      limit: String(params.limit ?? 50),
      offset: String(params.offset ?? 0),
    });
    if (params.legal_entity_id) q.set('legal_entity_id', params.legal_entity_id);
    if (params.branch_id) q.set('branch_id', params.branch_id);
    return reportingRequest('GET', `/api/v2/reporting/drilldown?${q.toString()}`, token);
  },

  getJournalDetail(journalId: string, token?: string | null): Promise<JournalFullDetailResponse> {
    return reportingRequest(
      'GET',
      `/api/v2/accounting/gl/journals/${encodeURIComponent(journalId)}`,
      token
    );
  },
};
