import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ProjectBillingType,
  ProjectBudgetLineRecord,
  ProjectCostEntryRecord,
  ProjectMilestoneRecord,
  ProjectProfitabilitySummary,
  ProjectRecord,
} from '../shared/projects/projectEngine.ts';
import type {
  OperationsEngineRuleRecord,
  ResolvedEngineState,
  ReusableEngineKey,
} from '../shared/engineSwitches.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function prjRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'prj'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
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
    throw new ApiHttpError(
      res.status,
      errObj?.message || `Request failed (${res.status})`,
      errObj?.code
    );
  }
  return parsed as unknown as T;
}

export interface EnrichedProjectRecord extends ProjectRecord {
  budget_lines: ProjectBudgetLineRecord[];
  milestones: ProjectMilestoneRecord[];
  cost_entries: ProjectCostEntryRecord[];
  profitability: ProjectProfitabilitySummary;
}

export async function listProjects(token?: string | null): Promise<EnrichedProjectRecord[]> {
  const res = await prjRequest<{ projects: EnrichedProjectRecord[] }>(
    'GET',
    '/api/v2/projects',
    token
  );
  return res.projects || [];
}

export async function createProject(
  input: {
    name: string;
    project_code?: string;
    customer_name?: string;
    billing_type?: ProjectBillingType;
    start_date?: string;
    target_end_date?: string;
    contract_revenue_minor: number;
    budget_material_minor?: number;
    budget_labour_minor?: number;
    budget_subcontract_minor?: number;
    budget_overhead_minor?: number;
    milestones?: Array<{ title: string; due_date?: string; billing_amount_minor: number }>;
  },
  token?: string | null
) {
  return prjRequest('POST', '/api/v2/projects', token, input, 'prj');
}

export async function addProjectMilestone(
  projectId: string,
  input: { title: string; due_date?: string; billing_amount_minor: number; seq_no?: number },
  token?: string | null
) {
  return prjRequest(
    'POST',
    `/api/v2/projects/${encodeURIComponent(projectId)}/milestones`,
    token,
    input,
    'pms'
  );
}

export async function billProjectMilestone(
  projectId: string,
  milestoneId: string,
  input?: { billing_amount_minor?: number; billing_date?: string },
  token?: string | null
) {
  return prjRequest(
    'POST',
    `/api/v2/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(milestoneId)}/bill`,
    token,
    input || {},
    'pbil'
  );
}

export async function recordProjectCost(
  projectId: string,
  input: {
    entry_type: 'MATERIAL' | 'LABOUR' | 'SUBCONTRACT' | 'OVERHEAD';
    sku_id?: string;
    qty_milli?: number;
    hours_milli?: number;
    unit_cost_minor?: number;
    amount_minor?: number;
    worker_name?: string;
    supplier_name?: string;
    description: string;
    entry_date?: string;
  },
  token?: string | null
) {
  return prjRequest(
    'POST',
    `/api/v2/projects/${encodeURIComponent(projectId)}/costs`,
    token,
    input,
    'pcst'
  );
}

export async function recognizeProjectCogs(
  projectId: string,
  input?: { amount_minor?: number; close_project?: boolean },
  token?: string | null
) {
  return prjRequest(
    'POST',
    `/api/v2/projects/${encodeURIComponent(projectId)}/recognize-cogs`,
    token,
    input || {},
    'pwip'
  );
}

export async function getProjectsRules(token?: string | null): Promise<{
  rules: OperationsEngineRuleRecord[];
  effective: Record<string, unknown>;
}> {
  return prjRequest('GET', '/api/v2/projects/rules', token);
}

export async function getEngineSwitches(token?: string | null): Promise<{
  effective: Record<ReusableEngineKey, ResolvedEngineState>;
}> {
  return prjRequest('GET', '/api/v2/engines/switches', token);
}

export async function toggleEngineSwitch(
  input: {
    engine_key: ReusableEngineKey;
    enabled: boolean;
    vertical_id?: string;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
  },
  token?: string | null
) {
  return prjRequest('POST', '/api/v2/engines/switches', token, input, 'engsw');
}
