import {
  computeNextJobStateAfterFailure,
  DEFAULT_JOB_LEASE_TIMEOUT_MS,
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
const ENQUEUE_LOOKUP_CHUNK_SIZE = 24;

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

    const insertedRow = await this.db
      .prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, NULL, ?, ?)
        ON CONFLICT(business_id, type, idempotency_key) DO NOTHING
        RETURNING *`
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
      .first<JobRecord>();

    if (insertedRow) {
      return {
        job: insertedRow,
        deduplicated: false,
      };
    }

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
      deduplicated: true,
    };
  }

  async enqueueBatch<T extends Record<string, unknown>>(
    inputs: Array<EnqueueJobInput<T>>
  ): Promise<EnqueueJobResult[]> {
    const result = await this.enqueueBatchInternal(inputs, []);
    return result.jobs;
  }

  /**
   * Atomically commits caller-owned sidecar statements with the queued jobs.
   * Sidecar batches are limited to one lookup chunk so every statement shares
   * the same D1 transaction and the returned sidecar results remain indexable.
   */
  async enqueueBatchWithSidecar<T extends Record<string, unknown>>(
    inputs: Array<EnqueueJobInput<T>>,
    sidecarStatements: D1Statement[]
  ): Promise<{ jobs: EnqueueJobResult[]; sidecarResults: unknown[] }> {
    if (inputs.length > ENQUEUE_LOOKUP_CHUNK_SIZE) {
      throw new RangeError(
        `enqueueBatchWithSidecar accepts at most ${ENQUEUE_LOOKUP_CHUNK_SIZE} jobs per atomic sidecar batch.`
      );
    }
    if (sidecarStatements.length > 0 && typeof this.db.batch !== 'function') {
      throw new Error('Atomic sidecar enqueue requires D1 batch support.');
    }
    return this.enqueueBatchInternal(inputs, sidecarStatements);
  }

  private async enqueueBatchInternal<T extends Record<string, unknown>>(
    inputs: Array<EnqueueJobInput<T>>,
    sidecarStatements: D1Statement[]
  ): Promise<{ jobs: EnqueueJobResult[]; sidecarResults: unknown[] }> {
    if (inputs.length > MAX_BATCH_SIZE) {
      throw new RangeError(`enqueueBatch accepts at most ${MAX_BATCH_SIZE} jobs per call.`);
    }
    if (inputs.length === 0) {
      if (sidecarStatements.length > 0) {
        if (typeof this.db.batch !== 'function') {
          throw new Error('Atomic sidecar enqueue requires D1 batch support.');
        }
        return { jobs: [], sidecarResults: await this.db.batch(sidecarStatements) };
      }
      return { jobs: [], sidecarResults: [] };
    }

    const nowIso = new Date().toISOString();
    const prepared = inputs.map((input) => {
      const businessId = cleanBusinessId(input.business_id);
      const branchId = cleanBranchId(input.branch_id);
      const idempotencyKey = cleanIdempotencyKey(input.idempotency_key);
      if (!businessId) throw new Error('business_id is required to enqueue a job.');
      if (!isValidJobType(input.type)) {
        throw new Error(`Unsupported job type: ${String(input.type)}`);
      }
      if (!idempotencyKey) throw new Error('idempotency_key is required to enqueue a job.');

      const nextRunAt =
        typeof input.run_at === 'string' && input.run_at.trim()
          ? input.run_at.trim()
          : nowIso;
      const maxAttempts = Math.max(
        1,
        Math.min(10, Math.trunc(Number(input.max_attempts || DEFAULT_MAX_JOB_ATTEMPTS)))
      );
      const id = makeJobId();
      const statement = this.db.prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, NULL, ?, ?)
        ON CONFLICT(business_id, type, idempotency_key) DO NOTHING`
      ).bind(
        id,
        businessId,
        branchId,
        input.type,
        JSON.stringify(input.payload ?? {}),
        maxAttempts,
        nextRunAt,
        idempotencyKey,
        nowIso,
        nowIso
      );
      return {
        id,
        key: JSON.stringify([businessId, input.type, idempotencyKey]),
        statement,
      };
    });

    const out: EnqueueJobResult[] = new Array(prepared.length);
    let sidecarResults: unknown[] = [];
    for (let offset = 0; offset < prepared.length; offset += ENQUEUE_LOOKUP_CHUNK_SIZE) {
      const chunk = prepared.slice(offset, offset + ENQUEUE_LOOKUP_CHUNK_SIZE);
      const lookupKeys = chunk.map((item) =>
        JSON.parse(item.key) as [string, JobRecord['type'], string]
      );
      const lookupBusinessIds = [...new Set(lookupKeys.map(([businessId]) => businessId))];
      const lookupClauses = chunk.map(() =>
        '(business_id = ? AND type = ? AND idempotency_key = ?)'
      );
      const lookupBindings = lookupKeys.flatMap(([businessId, type, idempotencyKey]) => [
        businessId, type, idempotencyKey,
      ]);
      const lookupStatement = this.db.prepare(
        `SELECT * FROM jobs
         WHERE business_id IN (${lookupBusinessIds.map(() => '?').join(', ')})
           AND (${lookupClauses.join(' OR ')})`
      ).bind(...lookupBusinessIds, ...lookupBindings);

      if (typeof this.db.batch === 'function') {
        const prefixStatements = offset === 0 ? sidecarStatements : [];
        const batchResults = await this.db.batch([
          ...prefixStatements,
          ...chunk.map((item) => item.statement),
          lookupStatement,
        ]);
        const lookupIndex = prefixStatements.length + chunk.length;
        const lookupResult = batchResults[lookupIndex] as { results?: JobRecord[] } | undefined;
        if (offset === 0) {
          sidecarResults = batchResults.slice(0, prefixStatements.length);
        }
        const rows = lookupResult?.results || [];
        const rowsByKey = new Map(
          rows.map((row) => [
            JSON.stringify([row.business_id, row.type, row.idempotency_key]),
            row,
          ])
        );
        const freshIds = new Set(chunk.map((item) => item.id));
        const seenKeys = new Set<string>();
        for (let i = 0; i < chunk.length; i += 1) {
          const item = chunk[i];
          const job = rowsByKey.get(item.key);
          if (!job) throw new Error('Failed to persist or retrieve enqueued job.');
          const deduplicated = !freshIds.has(job.id) || seenKeys.has(item.key);
          seenKeys.add(item.key);
          out[offset + i] = { job, deduplicated };
        }
      } else {
        if (sidecarStatements.length > 0) {
          throw new Error('Atomic sidecar enqueue requires D1 batch support.');
        }
        for (const item of chunk) await item.statement.run();
        const lookupResult = await lookupStatement.all<JobRecord>();
        const rows = lookupResult.results || [];
        const rowsByKey = new Map(
          rows.map((row) => [
            JSON.stringify([row.business_id, row.type, row.idempotency_key]),
            row,
          ])
        );
        const freshIds = new Set(chunk.map((item) => item.id));
        const seenKeys = new Set<string>();
        for (let i = 0; i < chunk.length; i += 1) {
          const item = chunk[i];
          const job = rowsByKey.get(item.key);
          if (!job) throw new Error('Failed to persist or retrieve enqueued job.');
          const deduplicated = !freshIds.has(job.id) || seenKeys.has(item.key);
          seenKeys.add(item.key);
          out[offset + i] = { job, deduplicated };
        }
      }
    }
    return { jobs: out, sidecarResults };
  }

  async getById(jobId: string, businessId?: string, branchId?: string): Promise<JobRecord | null> {
    const cleanId = String(jobId || '').trim().slice(0, 96);
    if (!cleanId) return null;
    if (businessId && branchId) {
      return this.db
        .prepare('SELECT * FROM jobs WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1')
        .bind(cleanId, cleanBusinessId(businessId), cleanBranchId(branchId))
        .first<JobRecord>();
    }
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
    branchId?: string;
  }): Promise<JobRecord[]> {
    const businessId = cleanBusinessId(opts.businessId);
    const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.trunc(Number(opts.limit || 50))));
    const status = String(opts.status || '').trim();
    const branchId = opts.branchId ? cleanBranchId(opts.branchId) : null;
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
           WHERE business_id = ? AND status = ?${branchId ? ' AND branch_id = ?' : ''}
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .bind(...(branchId ? [businessId, status, branchId, limit] : [businessId, status, limit]))
        .all<JobRecord>();
      return res.results || [];
    }
    const res = await this.db
      .prepare(
        `SELECT * FROM jobs
         WHERE business_id = ?${branchId ? ' AND branch_id = ?' : ''}
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .bind(...(branchId ? [businessId, branchId, limit] : [businessId, limit]))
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
    const branchId = opts.branchId ? cleanBranchId(opts.branchId) : null;

    const updateRes = businessId && branchId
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
             WHERE id = ? AND business_id = ? AND branch_id = ? AND status IN ('failed', 'dead_letter')`
          )
          .bind(nowIso, nowIso, cleanId, businessId, branchId)
          .run()
      : businessId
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
      return this.getById(cleanId, businessId ?? undefined, branchId ?? undefined);
    }
    return this.getById(cleanId, businessId ?? undefined, branchId ?? undefined);
  }

  async claimDueJobs(opts: {
    limit?: number;
    workerId: string;
    nowIso?: string;
    leaseTimeoutMs?: number;
  }): Promise<JobRecord[]> {
    const limit = Math.max(
      1,
      Math.min(
        MAX_CLAIM_LIMIT,
        Math.trunc(Number(opts.limit || DEFAULT_SCHEDULED_CLAIM_LIMIT))
      )
    );
    const nowIso = opts.nowIso || new Date().toISOString();
    const parsedNowMs = Date.parse(nowIso);
    const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
    const leaseTimeoutMs =
      typeof opts.leaseTimeoutMs === 'number' && Number.isFinite(opts.leaseTimeoutMs)
        ? Math.max(1, Math.trunc(opts.leaseTimeoutMs))
        : DEFAULT_JOB_LEASE_TIMEOUT_MS;
    const staleBeforeIso = new Date(nowMs - leaseTimeoutMs).toISOString();
    const workerId = String(opts.workerId || 'cron').slice(0, 64);

    // 1. Recover expired in-flight leases (uses partial index idx_jobs_running_lease).
    // Exhausted leases move directly to dead_letter; others return to failed for immediate claim.
    await this.db
      .prepare(
        `UPDATE jobs
         SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'failed' END,
             next_run_at = CASE WHEN attempts >= max_attempts THEN next_run_at ELSE ? END,
             last_error = COALESCE(
               last_error,
               CASE
                 WHEN attempts >= max_attempts THEN 'Job lease expired after maximum attempts'
                 ELSE 'Job lease expired before completion'
               END
             ),
             locked_by = NULL,
             locked_at = NULL,
             updated_at = ?
         WHERE status = 'running'
           AND (locked_at IS NULL OR locked_at <= ?)`
      )
      .bind(nowIso, nowIso, staleBeforeIso)
      .run();

    // 2. Atomically claim up to `limit` due jobs in a single SQLite/D1 statement.
    // Bounded UNION ALL reads at most `limit` rows per status via idx_jobs_due;
    // unary `+` on outer status/next_run_at ensures PK lookup (`id IN (...)`) with concurrency guards.
    const claimRes = await this.db
      .prepare(
        `UPDATE jobs
         SET status = 'running',
             attempts = attempts + 1,
             locked_by = ?,
             locked_at = ?,
             updated_at = ?
         WHERE id IN (
           SELECT id FROM (
             SELECT * FROM (
               SELECT id, next_run_at
               FROM jobs
               WHERE status = 'pending'
                 AND next_run_at <= ?
                 AND attempts < max_attempts
               ORDER BY next_run_at ASC
               LIMIT ?
             )
             UNION ALL
             SELECT * FROM (
               SELECT id, next_run_at
               FROM jobs
               WHERE status = 'failed'
                 AND next_run_at <= ?
                 AND attempts < max_attempts
               ORDER BY next_run_at ASC
               LIMIT ?
             )
           )
           ORDER BY next_run_at ASC
           LIMIT ?
         )
           AND +status IN ('pending', 'failed')
           AND +next_run_at <= ?
           AND attempts < max_attempts
         RETURNING *`
      )
      .bind(workerId, nowIso, nowIso, nowIso, limit, nowIso, limit, limit, nowIso)
      .all<JobRecord>();

    const claimed = [...(claimRes.results || [])];
    claimed.sort((a, b) => {
      if (a.next_run_at !== b.next_run_at) return a.next_run_at < b.next_run_at ? -1 : 1;
      if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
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
    const updateJobStmt = opts.job.locked_by
      ? this.db
          .prepare(
            `UPDATE jobs
             SET status = 'completed',
                 result_json = ?,
                 last_error = NULL,
                 locked_by = NULL,
                 locked_at = NULL,
                 completed_at = ?,
                 updated_at = ?
             WHERE id = ? AND status = 'running' AND locked_by = ?`
          )
          .bind(outputJson, nowIso, nowIso, opts.job.id, opts.job.locked_by)
      : this.db
          .prepare(
            `UPDATE jobs
             SET status = 'completed',
                 result_json = ?,
                 last_error = NULL,
                 locked_by = NULL,
                 locked_at = NULL,
                 completed_at = ?,
                 updated_at = ?
             WHERE id = ? AND status != 'completed'`
          )
          .bind(outputJson, nowIso, nowIso, opts.job.id);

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
      updateJobStmt,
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

    if (opts.job.locked_by) {
      await this.db
        .prepare(
          `UPDATE jobs
           SET status = ?,
               next_run_at = ?,
               last_error = ?,
               locked_by = NULL,
               locked_at = NULL,
               updated_at = ?
           WHERE id = ? AND status = 'running' AND locked_by = ?`
        )
        .bind(
          transition.status,
          transition.next_run_at,
          transition.last_error,
          nowIso,
          opts.job.id,
          opts.job.locked_by
        )
        .run();
    } else {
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
    }

    return transition;
  }
}
