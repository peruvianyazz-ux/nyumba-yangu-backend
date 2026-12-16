export const JOB_TYPES = [
  'etims_submit',
  'notify_email',
  'notify_sms',
  'report_generate',
  'stock_sync',
  'affiliate_reconcile',
  'forecast_ingest',
  'recurring_journal',
  'gl_integrity_check',
  'schedule_release',
  'fixed_asset_depreciation',
  'real_estate_rent_invoicing',
  'analytics_aggregate',
  'model_backtest_monthly',
  'price_alert_eval',
  'price_alert_dispatch',
  'partner_feed_sync',
  'partner_image_sync',
] as const;

export type JobType = (typeof JOB_TYPES)[number];

export type JobStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'dead_letter';

export const DEFAULT_MAX_JOB_ATTEMPTS = 5;
export const DEFAULT_BACKOFF_BASE_SECONDS = 30;
export const DEFAULT_BACKOFF_MAX_SECONDS = 3600;
export const DEFAULT_SCHEDULED_CLAIM_LIMIT = 5;
export const DEFAULT_JOB_LEASE_TIMEOUT_MS = 300_000;

export interface JobRecord {
  id: string;
  business_id: string;
  branch_id: string;
  type: JobType;
  payload: string;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  idempotency_key: string;
  last_error: string | null;
  result_json?: string | null;
  locked_by?: string | null;
  locked_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EnqueueJobInput<T extends Record<string, unknown> = Record<string, unknown>> {
  business_id: string;
  branch_id?: string;
  type: JobType;
  payload: T;
  idempotency_key: string;
  run_at?: string;
  max_attempts?: number;
}

export interface EnqueueJobResult {
  job: JobRecord;
  deduplicated: boolean;
}

export interface ListFailedJobsOptions {
  businessId?: string;
  status?: 'failed' | 'dead_letter' | 'all_failed';
  type?: JobType;
  limit?: number;
}

export interface RetryJobOptions {
  businessId?: string;
  branchId?: string;
  nowIso?: string;
}

export interface JobBus {
  enqueue<T extends Record<string, unknown>>(
    input: EnqueueJobInput<T>
  ): Promise<EnqueueJobResult>;
  enqueueBatch<T extends Record<string, unknown>>(
    inputs: Array<EnqueueJobInput<T>>
  ): Promise<EnqueueJobResult[]>;
  getById(jobId: string, businessId?: string): Promise<JobRecord | null>;
  listFailed(opts?: ListFailedJobsOptions): Promise<JobRecord[]>;
  retryJob(jobId: string, opts?: RetryJobOptions): Promise<JobRecord | null>;
}

export function isValidJobType(value: unknown): value is JobType {
  return (
    typeof value === 'string' &&
    (JOB_TYPES as readonly string[]).includes(value)
  );
}

export function computeRetryBackoffSeconds(
  attempts: number,
  baseSeconds = DEFAULT_BACKOFF_BASE_SECONDS,
  maxSeconds = DEFAULT_BACKOFF_MAX_SECONDS
): number {
  const safeAttempts = Math.max(1, Math.trunc(attempts));
  const safeBase = Math.max(1, Math.trunc(baseSeconds));
  const safeCap = Math.max(safeBase, Math.trunc(maxSeconds));
  const exponent = Math.min(12, safeAttempts - 1);
  return Math.min(safeCap, safeBase * 2 ** exponent);
}

export function computeNextJobStateAfterFailure(opts: {
  attempts: number;
  maxAttempts: number;
  errorMessage: string;
  nowMs?: number;
  baseBackoffSeconds?: number;
  maxBackoffSeconds?: number;
}): {
  status: 'failed' | 'dead_letter';
  next_run_at: string;
  last_error: string;
} {
  const attempts = Math.max(1, Math.trunc(opts.attempts));
  const maxAttempts = Math.max(1, Math.trunc(opts.maxAttempts || DEFAULT_MAX_JOB_ATTEMPTS));
  const nowMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs)
    ? opts.nowMs
    : Date.now();
  const cleanError = String(opts.errorMessage || 'Unknown job execution error')
    .trim()
    .slice(0, 500);

  if (attempts >= maxAttempts) {
    return {
      status: 'dead_letter',
      next_run_at: new Date(nowMs).toISOString(),
      last_error: cleanError,
    };
  }

  const delaySec = computeRetryBackoffSeconds(
    attempts,
    opts.baseBackoffSeconds,
    opts.maxBackoffSeconds
  );
  return {
    status: 'failed',
    next_run_at: new Date(nowMs + delaySec * 1000).toISOString(),
    last_error: cleanError,
  };
}
