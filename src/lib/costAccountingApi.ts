import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AbcTargetInput,
  AbcPoolEvaluation,
  CostAccountingRuleRecord,
  CostCentreRecord,
  CostCentreType,
  CostJobEntryRecord,
  DimensionProfitabilityReport,
  GlTotalsMinor,
  JobCostingSummary,
  JobEntryType,
  JobStatus,
  SegmentReportResult,
  StandardCostVarianceBreakdown,
  TransferPricingMethod,
  TransferPricingPolicyRecord,
  VerificationStatus,
} from '../shared/costAccounting/engine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function costRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'ca'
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

export interface CostAccountingMetaResponse {
  ok: boolean;
  business_id: string;
  branches: Array<{
    id: string;
    code: string;
    name: string;
    is_default: number;
    legal_entity_id: string;
  }>;
  departments: Array<{ id: string; branch_id: string; code: string; name: string }>;
  cost_centres: CostCentreRecord[];
  rules: CostAccountingRuleRecord[];
  transfer_policies: TransferPricingPolicyRecord[];
  coa: Array<{
    account_code: string;
    name: string;
    account_type: string;
    subtype: string | null;
    active: number | boolean;
    is_postable: boolean;
  }>;
}

export interface ProfitabilityResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  gl_totals: GlTotalsMinor;
  reports: {
    branch: DimensionProfitabilityReport;
    department: DimensionProfitabilityReport;
    cost_centre: DimensionProfitabilityReport;
    product: DimensionProfitabilityReport;
    service: DimensionProfitabilityReport;
    employee: DimensionProfitabilityReport;
    customer: DimensionProfitabilityReport;
    supplier: DimensionProfitabilityReport;
  };
  cost_centre_allocations: Array<{
    id: string;
    from_cost_centre_id: string;
    to_cost_centre_id: string;
    period_ym: string;
    basis: string;
    allocation_bps: number;
    amount_minor: number;
    journal_id: string | null;
    created_at: string;
  }>;
  segment_report: SegmentReportResult;
  transfers: StoredBranchTransferRow[];
}

export interface StoredAbcPoolRow {
  id: string;
  business_id: string;
  branch_id: string;
  cost_centre_id: string | null;
  code: string;
  name: string;
  driver_name: string;
  driver_unit: string;
  pool_cost_minor: number;
  total_driver_qty_milli: number;
  overhead_account_code: string;
  period_ym: string;
  active: number;
}

export interface StoredAbcAllocationRow {
  id: string;
  pool_id: string;
  target_type: string;
  target_id: string;
  target_name: string;
  period_ym: string;
  driver_qty_milli: number;
  allocated_minor: number;
  journal_id: string | null;
  created_at: string;
}

export interface StoredStandardCostCardRow {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  sku_name: string;
  cost_centre_id: string | null;
  effective_from: string;
  effective_to: string | null;
  std_material_qty_milli: number;
  std_material_price_minor: number;
  std_labour_hours_milli: number;
  std_labour_rate_minor: number;
  std_var_oh_rate_minor: number;
  std_fixed_oh_rate_minor: number;
  std_budgeted_units_milli: number;
}

export interface StoredStandardVarianceRow {
  id: string;
  card_id: string;
  sku_id: string;
  period_ym: string;
  actual_units_milli: number;
  material_price_var_minor: number;
  material_usage_var_minor: number;
  labour_rate_var_minor: number;
  labour_efficiency_var_minor: number;
  var_oh_spend_var_minor: number;
  var_oh_eff_var_minor: number;
  fixed_oh_budget_var_minor: number;
  fixed_oh_volume_var_minor: number;
  total_variance_minor: number;
  journal_id: string | null;
  created_at: string;
}

export interface StoredBranchTransferRow {
  id: string;
  from_branch_id: string;
  to_branch_id: string;
  policy_id: string | null;
  sku_id: string | null;
  description: string;
  entry_date: string;
  period_ym: string;
  qty_milli: number;
  base_cost_minor: number;
  transfer_price_minor: number;
  markup_minor: number;
  tax_rate_bps: number;
  tax_minor: number;
  total_minor: number;
  from_journal_id: string | null;
  to_journal_id: string | null;
  eliminated_on_consolidation: number;
}

export const costAccountingApi = {
  getMeta(token?: string | null) {
    return costRequest<CostAccountingMetaResponse>('GET', '/api/v2/cost-accounting/meta', token);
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
    return costRequest<{ ok: boolean; rule: CostAccountingRuleRecord }>(
      'POST',
      '/api/v2/cost-accounting/rules',
      token,
      payload,
      'ca_rule'
    );
  },

  saveCostCentre(
    payload: {
      id?: string;
      branch_id: string;
      department_id?: string | null;
      code: string;
      name: string;
      centre_type: CostCentreType;
      overhead_account_code?: string;
      active?: boolean;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; cost_centre: CostCentreRecord }>(
      'POST',
      '/api/v2/cost-accounting/cost-centres',
      token,
      payload,
      'ca_cc'
    );
  },

  allocateCostCentre(
    payload: {
      branch_id: string;
      from_cost_centre_id: string;
      to_cost_centre_id: string;
      entry_date: string;
      basis: string;
      allocation_bps?: number;
      amount_minor: number;
      from_account_code?: string;
      to_account_code?: string;
      memo?: string;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; allocation: { id: string; journal_id: string } }>(
      'POST',
      '/api/v2/cost-accounting/cost-centres/allocate',
      token,
      payload,
      'ca_cca'
    );
  },

  getProfitability(periodYm: string, token?: string | null) {
    return costRequest<ProfitabilityResponse>(
      'GET',
      `/api/v2/cost-accounting/profitability?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  listJobs(token?: string | null) {
    return costRequest<{
      ok: boolean;
      jobs: JobCostingSummary[];
      entries: CostJobEntryRecord[];
    }>('GET', '/api/v2/cost-accounting/jobs', token);
  },

  saveJob(
    payload: {
      id?: string;
      branch_id: string;
      cost_centre_id?: string | null;
      job_code: string;
      name: string;
      status?: JobStatus;
      contract_price_minor: number;
      budget_material_minor: number;
      budget_labour_minor: number;
      budget_overhead_minor: number;
      wip_account_code?: string;
      cogs_account_code?: string;
      revenue_account_code?: string;
      start_date?: string;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; job: JobCostingSummary['job'] }>(
      'POST',
      '/api/v2/cost-accounting/jobs',
      token,
      payload,
      'ca_job'
    );
  },

  postJobEntry(
    jobId: string,
    payload: {
      branch_id?: string;
      entry_type: JobEntryType;
      entry_date: string;
      qty_milli?: number;
      unit_cost_minor?: number;
      amount_minor: number;
      counterpart_account_code?: string;
      description: string;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; entry: CostJobEntryRecord }>(
      'POST',
      `/api/v2/cost-accounting/jobs/${encodeURIComponent(jobId)}/entries`,
      token,
      payload,
      'ca_je'
    );
  },

  listAbc(periodYm: string, token?: string | null) {
    return costRequest<{
      ok: boolean;
      pools: StoredAbcPoolRow[];
      allocations: StoredAbcAllocationRow[];
    }>('GET', `/api/v2/cost-accounting/abc?period_ym=${encodeURIComponent(periodYm)}`, token);
  },

  saveAbcPool(
    payload: {
      id?: string;
      branch_id: string;
      cost_centre_id?: string | null;
      code: string;
      name: string;
      driver_name: string;
      driver_unit: string;
      pool_cost_minor: number;
      total_driver_qty_milli?: number;
      overhead_account_code?: string;
      period_ym: string;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; pool: StoredAbcPoolRow }>(
      'POST',
      '/api/v2/cost-accounting/abc/pools',
      token,
      payload,
      'ca_abcp'
    );
  },

  allocateAbcPool(
    payload: {
      pool_id: string;
      branch_id?: string;
      entry_date: string;
      pool_cost_minor?: number;
      target_expense_account_code?: string;
      targets: AbcTargetInput[];
    },
    token?: string | null
  ) {
    return costRequest<{
      ok: boolean;
      pool_id: string;
      journal_id: string;
      evaluation: AbcPoolEvaluation;
    }>('POST', '/api/v2/cost-accounting/abc/allocate', token, payload, 'ca_abca');
  },

  listStandardCosts(periodYm: string, token?: string | null) {
    return costRequest<{
      ok: boolean;
      cards: StoredStandardCostCardRow[];
      variances: StoredStandardVarianceRow[];
    }>(
      'GET',
      `/api/v2/cost-accounting/standard-costs?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  saveStandardCostCard(
    payload: {
      id?: string;
      branch_id: string;
      sku_id: string;
      sku_name: string;
      cost_centre_id?: string | null;
      effective_from: string;
      std_material_qty_milli: number;
      std_material_price_minor: number;
      std_labour_hours_milli: number;
      std_labour_rate_minor: number;
      std_var_oh_rate_minor: number;
      std_fixed_oh_rate_minor: number;
      std_budgeted_units_milli: number;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; card: StoredStandardCostCardRow }>(
      'POST',
      '/api/v2/cost-accounting/standard-costs/cards',
      token,
      payload,
      'ca_scc'
    );
  },

  recordStandardVariance(
    payload: {
      card_id: string;
      branch_id?: string;
      job_id?: string | null;
      entry_date: string;
      actual_units_milli: number;
      actual_material_qty_milli: number;
      actual_material_price_minor: number;
      actual_labour_hours_milli: number;
      actual_labour_rate_minor: number;
      actual_var_oh_minor: number;
      actual_fixed_oh_minor: number;
      post_journal?: boolean;
      variance_account_code?: string;
      offset_account_code?: string;
      memo?: string;
    },
    token?: string | null
  ) {
    return costRequest<{
      ok: boolean;
      variance: StandardCostVarianceBreakdown & {
        id: string;
        journal_id: string | null;
        period_ym: string;
      };
    }>('POST', '/api/v2/cost-accounting/standard-costs/variances', token, payload, 'ca_stdv');
  },

  listTransferPricing(periodYm: string, token?: string | null) {
    return costRequest<{
      ok: boolean;
      policies: TransferPricingPolicyRecord[];
      transfers: StoredBranchTransferRow[];
    }>(
      'GET',
      `/api/v2/cost-accounting/transfer-pricing?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  saveTransferPolicy(
    payload: {
      id?: string;
      code: string;
      name: string;
      method: TransferPricingMethod;
      markup_bps: number;
      effective_from: string;
      verification_status: VerificationStatus;
      notes?: string | null;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; policy: TransferPricingPolicyRecord }>(
      'POST',
      '/api/v2/cost-accounting/transfer-pricing/policies',
      token,
      payload,
      'ca_tpp'
    );
  },

  postBranchTransfer(
    payload: {
      from_branch_id: string;
      to_branch_id: string;
      policy_id?: string | null;
      method?: TransferPricingMethod;
      markup_bps?: number;
      negotiated_or_market_price_minor?: number | null;
      tax_rate_bps?: number;
      sku_id?: string | null;
      description: string;
      entry_date: string;
      qty_milli?: number;
      base_cost_minor: number;
    },
    token?: string | null
  ) {
    return costRequest<{ ok: boolean; transfer: StoredBranchTransferRow }>(
      'POST',
      '/api/v2/cost-accounting/transfer-pricing/post',
      token,
      payload,
      'ca_tp'
    );
  },
};
