import { isValidJobType, type JobType } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';
import { D1JobBus } from './d1JobBus.ts';
import { runScheduledJobsBatch } from './scheduled.ts';

const IDEMPOTENCY_TTL_SEC = 86_400;

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (ctx.role !== 'admin') {
    if (clean && clean !== ctx.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: cannot access jobs for another business.'
      );
    }
    return ctx.business_id;
  }
  return clean || ctx.business_id;
}

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string | null {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  return bodyKey || null;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND expires_at > ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function recordIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null,
  rowKey: string,
  result: unknown
): Promise<void> {
  if (!idempotencyKey) return;
  const nowIso = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  await db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      'jobs',
      rowKey,
      JSON.stringify(result),
      nowIso,
      expiresAt
    )
    .run();
}

function assertAdmin(ctx: BusinessContext): void {
  if (ctx.role !== 'admin') {
    throw new GuardError(403, 'FORBIDDEN', 'Platform admin privileges required.');
  }
  requirePermission(ctx, 'admin.*');
}

export const jobsModule: WorkerModule = {
  name: 'jobs',
  register(router) {
    router.post('/api/v2/jobs/enqueue', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const jobType = body.type;
      if (!isValidJobType(jobType)) {
        throw new GuardError(400, 'INVALID_JOB_TYPE', 'Unsupported job type.');
      }

      const idempotencyKey = extractIdempotencyKey(request, body);
      if (!idempotencyKey) {
        throw new GuardError(
          400,
          'MISSING_IDEMPOTENCY_KEY',
          'Idempotency-Key header or idempotency_key field is required.'
        );
      }

      const payload =
        body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? (body.payload as Record<string, unknown>)
          : {};
      const branchId =
        typeof body.branch_id === 'string' && body.branch_id.trim()
          ? body.branch_id.trim().slice(0, 48)
          : ctx.branch_ids[0] || 'main';

      if (
        ctx.role !== 'admin' &&
        branchId !== 'main' &&
        ctx.branch_ids.length > 0 &&
        !ctx.branch_ids.includes(branchId)
      ) {
        throw new GuardError(403, 'FORBIDDEN', `Branch '${branchId}' does not belong to business.`);
      }

      const bus = new D1JobBus(env.DB);
      const enqueued = await bus.enqueue({
        business_id: businessId,
        branch_id: branchId,
        type: jobType,
        payload,
        idempotency_key: idempotencyKey,
        run_at: typeof body.run_at === 'string' ? body.run_at : undefined,
        max_attempts:
          typeof body.max_attempts === 'number' ? body.max_attempts : undefined,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        job: enqueued.job,
        deduplicated: enqueued.deduplicated,
      });
    });

    router.get('/api/v2/jobs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const status = url.searchParams.get('status') || undefined;
      const limit = Number(url.searchParams.get('limit') || 50);

      const bus = new D1JobBus(env.DB);
      const jobs = await bus.listByBusiness({ businessId, status, limit });
      return jsonResponse({
        ok: true,
        business_id: businessId,
        jobs,
      });
    });

    router.post('/api/v2/jobs/:id/retry', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const jobId = String(params.id || '').trim();
      if (!jobId) {
        throw new GuardError(400, 'MISSING_JOB_ID', 'Job id is required.');
      }

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const bus = new D1JobBus(env.DB);
      const existing = await bus.getById(jobId, businessId);
      if (!existing) {
        throw new GuardError(404, 'JOB_NOT_FOUND', 'Job not found for this business.');
      }
      if (existing.status !== 'failed' && existing.status !== 'dead_letter') {
        throw new GuardError(
          409,
          'JOB_NOT_RETRYABLE',
          `Job ${existing.id} is '${existing.status}' and cannot be retried.`
        );
      }

      const retried = await bus.retryJob(jobId, { businessId });
      const responsePayload = {
        ok: true,
        business_id: businessId,
        job: retried,
      };
      await recordIdempotencyReplay(env.DB, businessId, idempotencyKey, jobId, responsePayload);
      return jsonResponse(responsePayload);
    });

    router.get('/api/v2/admin/jobs/failed', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      assertAdmin(ctx);

      const statusParam = String(url.searchParams.get('status') || 'all_failed').trim();
      const status =
        statusParam === 'dead_letter' || statusParam === 'failed'
          ? statusParam
          : 'all_failed';
      const rawType = url.searchParams.get('type');
      const type: JobType | undefined = isValidJobType(rawType) ? rawType : undefined;
      const businessId = url.searchParams.get('business_id')?.trim() || undefined;
      const limit = Number(url.searchParams.get('limit') || 50);

      const bus = new D1JobBus(env.DB);
      const jobs = await bus.listFailed({ businessId, status, type, limit });
      return jsonResponse({
        ok: true,
        jobs,
        counts: {
          total: jobs.length,
          dead_letter: jobs.filter((j) => j.status === 'dead_letter').length,
          failed: jobs.filter((j) => j.status === 'failed').length,
        },
      });
    });

    router.post('/api/v2/admin/jobs/:id/retry', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      assertAdmin(ctx);
      const body = await readJsonBody(request);
      const jobId = String(params.id || '').trim();
      if (!jobId) {
        throw new GuardError(400, 'MISSING_JOB_ID', 'Job id is required.');
      }

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, 'platform_admin', idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const bus = new D1JobBus(env.DB);
      const existing = await bus.getById(jobId);
      if (!existing) {
        throw new GuardError(404, 'JOB_NOT_FOUND', 'Job not found.');
      }
      if (existing.status !== 'failed' && existing.status !== 'dead_letter') {
        throw new GuardError(
          409,
          'JOB_NOT_RETRYABLE',
          `Job ${existing.id} is '${existing.status}' and cannot be retried.`
        );
      }

      const retried = await bus.retryJob(jobId);
      const responsePayload = {
        ok: true,
        job: retried,
      };
      await recordIdempotencyReplay(
        env.DB,
        'platform_admin',
        idempotencyKey,
        jobId,
        responsePayload
      );
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/admin/jobs/run-due', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertAdmin(ctx);
      const body = await readJsonBody(request);
      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, 'platform_admin', idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const maxJobs = Math.max(1, Math.min(10, Math.trunc(Number(body.max_jobs || 5))));
      const summary = await runScheduledJobsBatch(env, {
        maxJobs,
        workerId: `admin_${ctx.uid}`,
      });
      const responsePayload = { ok: true, summary };
      await recordIdempotencyReplay(
        env.DB,
        'platform_admin',
        idempotencyKey,
        'run_due',
        responsePayload
      );
      return jsonResponse(responsePayload);
    });
  },
};
