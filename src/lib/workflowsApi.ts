import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type { StaffActorHeaders } from './governanceApi.ts';
import type { ApprovalRecord } from '../shared/governance/approvals.ts';
import type {
  WorkflowApproverType,
  WorkflowDefinitionRecord,
  WorkflowInstanceRecord,
  WorkflowStepEventRecord,
  WorkflowStepRecord,
} from '../shared/workflows/engine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function wfRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: { idempotencyPrefix?: string; staffHeaders?: StaffActorHeaders }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
  if (opts?.staffHeaders?.staffId) headers['x-staff-id'] = opts.staffHeaders.staffId;
  if (opts?.staffHeaders?.staffRole) headers['x-staff-role'] = opts.staffHeaders.staffRole;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(opts?.idempotencyPrefix || 'wf');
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

export interface WorkflowDefinitionWithSteps extends WorkflowDefinitionRecord {
  steps: WorkflowStepRecord[];
}

export interface WorkflowInstanceWithEvents extends WorkflowInstanceRecord {
  events: WorkflowStepEventRecord[];
}

export const workflowsApi = {
  listDefinitions(
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; definitions: WorkflowDefinitionWithSteps[] }> {
    return wfRequest('GET', '/api/v2/workflows/definitions', token, undefined, { staffHeaders });
  },

  saveDefinition(
    payload: {
      id?: string;
      branch_id?: string;
      workflow_code: string;
      name: string;
      entity_type: string;
      action_type: string;
      description?: string;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      active?: boolean;
      steps: Array<{
        step_no: number;
        step_name: string;
        approver_type: WorkflowApproverType;
        approver_role?: string;
        approver_uid?: string;
        required_approvals?: number;
        escalate_after_days: number;
        escalate_to_role?: string;
        escalate_to_uid?: string;
      }>;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; definition: WorkflowDefinitionWithSteps }> {
    return wfRequest('POST', '/api/v2/workflows/definitions', token, payload, {
      idempotencyPrefix: 'wf_def',
      staffHeaders,
    });
  },

  listInstances(
    status?: string,
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; instances: WorkflowInstanceWithEvents[] }> {
    const qs = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
    return wfRequest('GET', `/api/v2/workflows/instances${qs}`, token, undefined, { staffHeaders });
  },

  startInstance(
    payload: {
      workflow_code?: string;
      entity_type: string;
      entity_id?: string;
      action_type: string;
      summary: string;
      amount_minor?: number;
      payload?: Record<string, unknown>;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    instance: WorkflowInstanceRecord;
    approval: ApprovalRecord;
    step: WorkflowStepRecord;
  }> {
    return wfRequest('POST', '/api/v2/workflows/instances', token, payload, {
      idempotencyPrefix: 'wf_inst',
      staffHeaders,
    });
  },

  escalateDue(
    payload?: { as_of_iso?: string; limit?: number },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    checked_count: number;
    escalated_count: number;
  }> {
    return wfRequest('POST', '/api/v2/workflows/escalate-due', token, payload || {}, {
      idempotencyPrefix: 'wf_esc',
      staffHeaders,
    });
  },
};
