import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ActivityDriverType,
  BudgetCapitalRuleRecord,
  BudgetDirection,
  BudgetHeaderRecord,
  BudgetLineRecord,
  BudgetMode,
  BudgetStatus,
  BudgetType,
  BudgetVarianceSummary,
  CashFlowSection,
  ForecastMethod,
  VerificationStatus,
} from '../shared/finance/budgets.ts';
import type { ScenarioDefinition } from '../shared/finance/capital.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function budgetRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'bud'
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

export interface BudgetMetaResponse {
  ok: boolean;
  business_id: string;
  branches: Array<{ id: string; code: string; name: string; is_default: number }>;
  departments: Array<{ id: string; branch_id: string; code: string; name: string }>;
  rules: BudgetCapitalRuleRecord[];
  coa: Array<{
    account_code: string;
    name: string;
    account_type: string;
    active: number | boolean;
    is_postable: boolean;
  }>;
}

export interface SaveBudgetLineInput {
  id?: string;
  branch_id?: string;
  department_id?: string | null;
  period_ym?: string;
  line_code: string;
  line_name: string;
  account_code?: string | null;
  sku_id?: string | null;
  cash_flow_section?: CashFlowSection | null;
  direction: BudgetDirection;
  budget_mode: BudgetMode;
  static_budget_minor: number;
  fixed_amount_minor: number;
  variable_amount_minor: number;
  activity_driver_type: ActivityDriverType;
  budget_driver_qty: number;
  actual_driver_qty: number;
  actual_override_minor?: number | null;
  forecast_override_minor?: number | null;
  management_commentary?: string | null;
  variance_root_cause?: string | null;
  corrective_action?: string | null;
}

export interface SaveBudgetPayload {
  id?: string;
  branch_id?: string;
  department_id?: string | null;
  name: string;
  budget_type: BudgetType;
  budget_mode: BudgetMode;
  fiscal_year: number;
  period_ym?: string | null;
  currency?: string;
  status?: BudgetStatus;
  forecast_method?: ForecastMethod;
  forecast_override_minor?: number | null;
  management_commentary?: string | null;
  variance_root_cause?: string | null;
  corrective_action?: string | null;
  lines: SaveBudgetLineInput[];
}

export interface StoredCapitalProjectRow {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  department_id: string | null;
  budget_id: string | null;
  code: string;
  name: string;
  category: string;
  status: string;
  currency: string;
  initial_outlay_minor: number;
  salvage_value_minor: number;
  project_life_periods: number;
  discount_rate_bps: number;
  finance_rate_bps: number;
  reinvest_rate_bps: number;
  tax_rate_bps: number;
  risk_free_rate_bps: number;
  beta_milli: number;
  market_risk_premium_bps: number;
  equity_value_minor: number;
  debt_value_minor: number;
  pre_tax_cost_of_debt_bps: number;
  cash_flows_json: string;
  scenarios_json: string | null;
  management_commentary: string | null;
  approved_journal_id: string | null;
  approved_by: string | null;
  approved_at: string | null;
  updated_at: string;
}

export interface SaveCapitalProjectPayload {
  id?: string;
  branch_id?: string;
  department_id?: string | null;
  budget_id?: string | null;
  code: string;
  name: string;
  category?: string;
  status?: string;
  currency?: string;
  initial_outlay_minor: number;
  salvage_value_minor?: number;
  discount_rate_bps: number;
  finance_rate_bps?: number;
  reinvest_rate_bps?: number;
  tax_rate_bps?: number;
  risk_free_rate_bps?: number;
  beta_milli?: number;
  market_risk_premium_bps?: number;
  equity_value_minor?: number;
  debt_value_minor?: number;
  pre_tax_cost_of_debt_bps?: number;
  periodic_cash_flows_minor: number[];
  scenarios?: ScenarioDefinition[];
  management_commentary?: string | null;
}

export const budgetsCapitalApi = {
  getMeta(token?: string | null) {
    return budgetRequest<BudgetMetaResponse>('GET', '/api/v2/budgets/meta', token);
  },

  saveRule(
    payload: {
      id?: string;
      rule_code: string;
      rule_value_text?: string | null;
      rule_value_bps?: number | null;
      rule_value_minor?: number | null;
      effective_from: string;
      effective_to?: string | null;
      verification_status: VerificationStatus;
      description?: string | null;
    },
    token?: string | null
  ) {
    return budgetRequest<{ ok: boolean; rule: BudgetCapitalRuleRecord }>(
      'POST',
      '/api/v2/budgets/rules',
      token,
      payload,
      'bud_rule'
    );
  },

  listBudgets(
    params?: { fiscal_year?: number; budget_type?: BudgetType; branch_id?: string },
    token?: string | null
  ) {
    const qs = new URLSearchParams();
    if (params?.fiscal_year) qs.set('fiscal_year', String(params.fiscal_year));
    if (params?.budget_type) qs.set('budget_type', params.budget_type);
    if (params?.branch_id) qs.set('branch_id', params.branch_id);
    const q = qs.toString();
    return budgetRequest<{ ok: boolean; budgets: BudgetHeaderRecord[] }>(
      'GET',
      `/api/v2/budgets${q ? `?${q}` : ''}`,
      token
    );
  },

  saveBudget(payload: SaveBudgetPayload, token?: string | null) {
    return budgetRequest<{
      ok: boolean;
      budget: BudgetHeaderRecord;
      lines: BudgetLineRecord[];
    }>('POST', '/api/v2/budgets', token, payload, 'bud_save');
  },

  getBudgetVariance(budgetId: string, asOfPeriodYm?: string, token?: string | null) {
    const qs = new URLSearchParams();
    if (asOfPeriodYm) qs.set('as_of_period_ym', asOfPeriodYm);
    const q = qs.toString();
    return budgetRequest<{
      ok: boolean;
      summary: BudgetVarianceSummary;
      alert_rule_verification_status: VerificationStatus;
      journal_links: Array<{
        id: string;
        budget_line_id: string | null;
        journal_id: string;
        event_type: string;
        amount_minor: number;
        entry_date: string;
      }>;
    }>(
      'GET',
      `/api/v2/budgets/${encodeURIComponent(budgetId)}/variance${q ? `?${q}` : ''}`,
      token
    );
  },

  saveCommentary(
    budgetId: string,
    payload: {
      budget_line_id?: string;
      status?: BudgetStatus;
      forecast_method?: ForecastMethod;
      forecast_override_minor?: number | null;
      actual_override_minor?: number | null;
      actual_driver_qty?: number | null;
      management_commentary?: string | null;
      variance_root_cause?: string | null;
      corrective_action?: string | null;
    },
    token?: string | null
  ) {
    return budgetRequest<{ ok: boolean; budget_id: string; updated_at: string }>(
      'POST',
      `/api/v2/budgets/${encodeURIComponent(budgetId)}/commentary`,
      token,
      payload,
      'bud_cmt'
    );
  },

  postBudgetEvent(
    budgetId: string,
    payload: {
      budget_line_id?: string;
      branch_id?: string;
      entry_date: string;
      debit_account_code: string;
      credit_account_code: string;
      amount_minor: number;
      memo: string;
      source_type?: 'EXPENSE' | 'FIXED_ASSET_ACQ' | 'ACCRUAL' | 'MANUAL';
    },
    token?: string | null
  ) {
    return budgetRequest<{
      ok: boolean;
      journal_id: string;
      total_debit_minor: number;
      total_credit_minor: number;
    }>(
      'POST',
      `/api/v2/budgets/${encodeURIComponent(budgetId)}/post-event`,
      token,
      payload,
      'bud_je'
    );
  },

  listCapitalProjects(token?: string | null) {
    return budgetRequest<{
      ok: boolean;
      projects: StoredCapitalProjectRow[];
      rules: BudgetCapitalRuleRecord[];
    }>('GET', '/api/v2/capital/projects', token);
  },

  saveCapitalProject(payload: SaveCapitalProjectPayload, token?: string | null) {
    return budgetRequest<{ ok: boolean; project: StoredCapitalProjectRow }>(
      'POST',
      '/api/v2/capital/projects',
      token,
      payload,
      'cap_save'
    );
  },

  approveCapitalProject(
    projectId: string,
    payload: {
      post_journal?: boolean;
      amount_minor?: number;
      asset_account_code?: string;
      funding_account_code?: string;
      entry_date?: string;
    },
    token?: string | null
  ) {
    return budgetRequest<{
      ok: boolean;
      project_id: string;
      status: string;
      journal_id: string | null;
    }>(
      'POST',
      `/api/v2/capital/projects/${encodeURIComponent(projectId)}/approve`,
      token,
      payload,
      'cap_appr'
    );
  },
};
