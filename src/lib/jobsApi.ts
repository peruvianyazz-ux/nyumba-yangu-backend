import { ApiHttpError, getStoredToken, resolveApiUrl } from '../lib/api.ts';
import type { JobRecord, JobType } from '../shared/jobs/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function jobsRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix?: string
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
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix || 'jobs');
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

export interface FailedJobsResponse {
  ok: boolean;
  jobs: JobRecord[];
  counts: {
    total: number;
    dead_letter: number;
    failed: number;
  };
}

export interface ScheduledRunSummary {
  claimed: number;
  completed: number;
  deduplicated: number;
  retried: number;
  dead_lettered: number;
}

export const jobsApi = {
  listAdminFailedJobs(
    opts?: {
      status?: 'all_failed' | 'dead_letter' | 'failed';
      type?: JobType | 'all';
      businessId?: string;
      limit?: number;
    },
    token?: string | null
  ): Promise<FailedJobsResponse> {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set('status', opts.status);
    if (opts?.type && opts.type !== 'all') qs.set('type', opts.type);
    if (opts?.businessId?.trim()) qs.set('business_id', opts.businessId.trim());
    if (opts?.limit) qs.set('limit', String(opts.limit));
    const queryStr = qs.toString();
    return jobsRequest(
      'GET',
      `/api/v2/admin/jobs/failed${queryStr ? `?${queryStr}` : ''}`,
      token
    );
  },

  retryAdminJob(
    jobId: string,
    token?: string | null
  ): Promise<{ ok: boolean; job: JobRecord }> {
    return jobsRequest(
      'POST',
      `/api/v2/admin/jobs/${encodeURIComponent(jobId)}/retry`,
      token,
      {},
      'adm_job_retry'
    );
  },

  runDueJobsBatch(
    maxJobs = 5,
    token?: string | null
  ): Promise<{ ok: boolean; summary: ScheduledRunSummary }> {
    return jobsRequest(
      'POST',
      '/api/v2/admin/jobs/run-due',
      token,
      { max_jobs: maxJobs },
      'adm_job_run'
    );
  },
};
