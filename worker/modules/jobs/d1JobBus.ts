import {
  computeNextJobStateAfterFailure,
  DEFAULT_MAX_JOB_ATTEMPTS,
  DEFAULT_SCHEDULED_CLAIM_LIMIT,
  isValidJobType,
  type EnqueueJobInput,
  type EnqueueJobResult,
  type JobBus,
  type JobRecord,
  type ListFailedJobsOptions,
  type RetryJobOptions,
} from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const MAX_LIST_LIMIT = 100;
const MAX_CLAIM_LIMIT = 10;
const MAX_BATCH_SIZE = 50;

function makeJobId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `job_${rand}`;
}

function cleanBusinessId(raw: string): string {
  return String(raw || '').trim().slice(0, 96);
}

function cleanBranchId(raw?: string): string {
  const clean = String(raw || '').trim().slice(0, 48);
  return clean || 'main';
}

function cleanIdempotencyKey(raw: string): string {
  return String(raw || '').trim().slice(0, 128);
}

async function runBatch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_BATCH_SIZE) {
    const chunk = statements.slice(i, i + MAX_BATCH_SIZE);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const stmt of chunk) {
        await stmt.run();
      }
    }
  }
}

export class D1JobBus implements JobBus {
  private readonly db: Env['DB'];

  constructor(db: Env['DB']) {
    this.db = db;
  }

  async enqueue<T extends Record<string, unknown>>(
    input: EnqueueJobInput<T>
  ): Promise<EnqueueJobResult> {
    const businessId = cleanBusinessId(input.business_id);
    const branchId = cleanBranchId(input.branch_id);
    const idempotencyKey = cleanIdempotencyKey(input.idempotency_key);
    if (!businessId) {
      throw new Error('business_id is required to enqueue a job.');
    }
    if (!isValidJobType(input.type)) {
      throw new Error(`Unsupported job type: ${String(input.type)}`);
    }
    if (!idempotencyKey) {
      throw new Error('idempotency_key is required to enqueue a job.');
    }

    const nowIso = new Date().toISOString();
    const nextRunAt =
      typeof input.run_at === 'string' && input.run_at.trim()
        ? input.run_at.trim()
        : nowIso;
    const maxAttempts = Math.max(
      1,
      Math.min(10, Math.trunc(Number(input.max_attempts || DEFAULT_MAX_JOB_ATTEMPTS)))
    );
    const payloadJson = JSON.stringify(input.payload ?? {});
    const id = makeJobId();

    const insertRes = await this.db
      .prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, NULL, ?, ?)
        ON CONFLICT(business_id, type, idempotency_key) DO NOTHING`
      )
      .bind(
        id,
        businessId,
        branchId,
        input.type,
        payloadJson,
        maxAttempts,
        nextRunAt,
        idempotencyKey,
        nowIso,
        nowIso
      )
      .run();

    const insertedChanges = Number(insertRes.meta?.changes ?? 0);
    const row = await this.db
      .prepare(
        `SELECT * FROM jobs
         WHERE business_id = ? AND type = ? AND idempotency_key = ?
         LIMIT 1`
      )
      .bind(businessId, input.type, idempotencyKey)
      .first<JobRecord>();

    if (!row) {
      throw new Error('Failed to persist or retrieve enqueued job.');
    }

    return {
      job: row,
      deduplicated: insertedChanges === 0,
    };
  }

  async enqueueBatch<T extends Record<string, unknown>>(
    inputs: Array<EnqueueJobInput<T>>
  ): Promise<EnqueueJobResult[]> {
    const out: EnqueueJobResult[] = [];
    for (const item of inputs.slice(0, MAX_BATCH_SIZE)) {
      out.push(await this.enqueue(item));
    }
    return out;
  }

  async getById(jobId: string, businessId?: string): Promise<JobRecord | null> {
    const cleanId = String(jobId || '').trim().slice(0, 96);
    if (!cleanId) return null;
    if (businessId) {
      return this.db
        .prepare('SELECT * FROM jobs WHERE id = ? AND business_id = ? LIMIT 1')
        .bind(cleanId, cleanBusinessId(businessId))
        .first<JobRecord>();
    }
    return this.db
      .prepare('SELECT * FROM jobs WHERE id = ? LIMIT 1')
      .bind(cleanId)
      .first<JobRecord>();
  }

  async listByBusiness(opts: {
    businessId: string;
    status?: string;
    limit?: number;
  }): Promise<JobRecord[]> {
    const businessId = cleanBusinessId(opts.businessId);
    const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.trunc(Number(opts.limit || 50))));
    const status = String(opts.status || '').trim();
    if (
      status === 'pending' ||
      status === 'running' ||
      status === 'completed' ||
      status === 'failed' ||
      status === 'dead_letter'
    ) {
      const res = await this.db
        .prepare(
          `SELECT * FROM jobs
           WHERE business_id = ? AND status = ?
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .bind(businessId, status, limit)
        .all<JobRecord>();
      return res.results || [];
    }
    const res = await this.db
      .prepare(
        `SELECT * FROM jobs
         WHERE business_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .bind(businessId, limit)
      .all<JobRecord>();
    return res.results || [];
  }

  async listFailed(opts: ListFailedJobsOptions = {}): Promise<JobRecord[]> {
    const limit = Math.max(
      1,
      Math.min(MAX_LIST_LIMIT, Math.trunc(Number(opts.limit || 50)))
    );
    const statusMode = opts.status || 'all_failed';
    const statuses =
      statusMode === 'dead_letter'
        ? "('dead_letter')"
        : statusMode === 'failed'
          ? "('failed')"
          : "('dead_letter', 'failed')";

    const clauses: string[] = [`status IN ${statuses}`];
    const bindings: unknown[] = [];

    if (opts.businessId) {
      clauses.push('business_id = ?');
      bindings.push(cleanBusinessId(opts.businessId));
    }
    if (opts.type && isValidJobType(opts.type)) {
      clauses.push('type = ?');
      bindings.push(opts.type);
    }

    const sql = `SELECT * FROM jobs
      WHERE ${clauses.join(' AND ')}
      ORDER BY CASE WHEN status = 'dead_letter' THEN 0 ELSE 1 END, updated_at DESC
      LIMIT ?`;
    bindings.push(limit);

    const res = await this.db
      .prepare(sql)
      .bind(...bindings)
      .all<JobRecord>();
    return res.results || [];
  }

  async retryJob(jobId: string, opts: RetryJobOptions = {}): Promise<JobRecord | null> {
    const cleanId = String(jobId || '').trim().slice(0, 96);
    if (!cleanId) return null;
    const nowIso = opts.nowIso || new Date().toISOString();
    const businessId = opts.businessId ? cleanBusinessId(opts.businessId) : null;

    const updateRes = businessId
      ? await this.db
          .prepare(
            `UPDATE jobs
             SET status = 'pending',
                 attempts = 0,
                 next_run_at = ?,
                 last_error = NULL,
                 locked_by = NULL,
                 locked_at = NULL,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND status IN ('failed', 'dead_letter')`
          )
          .bind(nowIso, nowIso, cleanId, businessId)
          .run()
      : await this.db
          .prepare(
            `UPDATE jobs
             SET status = 'pending',
                 attempts = 0,
                 next_run_at = ?,
                 last_error = NULL,
                 locked_by = NULL,
                 locked_at = NULL,
                 updated_at = ?
             WHERE id = ? AND status IN ('failed', 'dead_letter')`
          )
          .bind(nowIso, nowIso, cleanId)
          .run();

    if (Number(updateRes.meta?.changes ?? 0) === 0) {
      return this.getById(cleanId, businessId ?? undefined);
    }
    return this.getById(cleanId, businessId ?? undefined);
  }

  async claimDueJobs(opts: {
    limit?: number;
    workerId: string;
    nowIso?: string;
  }): Promise<JobRecord[]> {
    const limit = Math.max(
      1,
      Math.min(
        MAX_CLAIM_LIMIT,
        Math.trunc(Number(opts.limit || DEFAULT_SCHEDULED_CLAIM_LIMIT))
      )
    );
    const nowIso = opts.nowIso || new Date().toISOString();
    const workerId = String(opts.workerId || 'cron').slice(0, 64);

    // Bounded read: fetch only up to `limit` due candidate jobs.
    const dueRes = await this.db
      .prepare(
        `SELECT * FROM jobs
         WHERE status IN ('pending', 'failed') AND next_run_at <= ?
         ORDER BY next_run_at ASC
         LIMIT ?`
      )
      .bind(nowIso, limit)
      .all<JobRecord>();

    const claimed: JobRecord[] = [];
    for (const candidate of dueRes.results || []) {
      const claimRes = await this.db
        .prepare(
          `UPDATE jobs
           SET status = 'running',
               attempts = attempts + 1,
               locked_by = ?,
               locked_at = ?,
               updated_at = ?
           WHERE id = ? AND status IN ('pending', 'failed') AND next_run_at <= ?`
        )
        .bind(workerId, nowIso, nowIso, candidate.id, nowIso)
        .run();

      if (Number(claimRes.meta?.changes ?? 0) === 1) {
        claimed.push({
          ...candidate,
          status: 'running',
          attempts: Number(candidate.attempts || 0) + 1,
          locked_by: workerId,
          locked_at: nowIso,
          updated_at: nowIso,
        });
      }
    }

    return claimed;
  }

  async markCompleted(opts: {
    job: JobRecord;
    output: unknown;
    extraStatements?: D1Statement[];
    nowIso?: string;
  }): Promise<void> {
    const nowIso = opts.nowIso || new Date().toISOString();
    const outputJson = JSON.stringify(opts.output ?? {});
    const stmts: D1Statement[] = [
      ...(opts.extraStatements || []),
      this.db
        .prepare(
          `INSERT OR IGNORE INTO job_executions (
            business_id, job_type, idempotency_key, job_id, status, output_json, executed_at
          ) VALUES (?, ?, ?, ?, 'completed', ?, ?)`
        )
        .bind(
          opts.job.business_id,
          opts.job.type,
          opts.job.idempotency_key,
          opts.job.id,
          outputJson,
          nowIso
        ),
      this.db
        .prepare(
          `UPDATE jobs
           SET status = 'completed',
               result_json = ?,
               last_error = NULL,
               locked_by = NULL,
               locked_at = NULL,
               completed_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(outputJson, nowIso, nowIso, opts.job.id),
    ];

    await runBatch(this.db, stmts);
  }

  async markFailedOrDeadLetter(opts: {
    job: JobRecord;
    errorMessage: string;
    nowMs?: number;
  }): Promise<{ status: 'failed' | 'dead_letter'; next_run_at: string; last_error: string }> {
    const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const transition = computeNextJobStateAfterFailure({
      attempts: opts.job.attempts,
      maxAttempts: opts.job.max_attempts,
      errorMessage: opts.errorMessage,
      nowMs,
    });

    await this.db
      .prepare(
        `UPDATE jobs
         SET status = ?,
             next_run_at = ?,
             last_error = ?,
             locked_by = NULL,
             locked_at = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(
        transition.status,
        transition.next_run_at,
        transition.last_error,
        nowIso,
        opts.job.id
      )
      .run();

    return transition;
  }
}
