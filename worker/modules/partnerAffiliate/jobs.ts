import type { JobRecord } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import type { JobHandlerResult } from '../jobs/handlers.ts';
import {
  getPartnerByIdScoped,
  ingestPartnerFeed,
  syncPartnerImagesToR2,
} from './service.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

export async function processPartnerFeedSyncJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<JobHandlerResult> {
  const partnerId = typeof payload.partner_id === 'string' ? payload.partner_id.trim() : '';
  if (!partnerId) {
    throw new Error('partner_feed_sync requires payload.partner_id');
  }
  const partner = await getPartnerByIdScoped(env.DB, job.business_id, partnerId);
  const jobBranchId = job.branch_id || 'main';
  if (String(partner.branch_id || 'main') !== jobBranchId) {
    throw new Error('partner_feed_sync job branch does not match its partner');
  }
  const inlinePayload = typeof payload.payload_text === 'string' ? payload.payload_text : null;

  const res = await ingestPartnerFeed({
    env,
    businessId: job.business_id,
    branchId: jobBranchId,
    partner,
    payloadText: inlinePayload,
    triggerKind: 'SCHEDULED_JOB',
    actorUid: 'job:partner_feed_sync',
    idempotencyKey: job.idempotency_key,
    nowIso,
  });

  return {
    output: {
      handler: 'partner_feed_sync',
      business_id: job.business_id,
      partner_id: partner.id,
      partner_code: partner.partner_code,
      run_id: res.run.id,
      imported_rows: res.imported_rows,
      matched_canonical: res.matched_canonical,
      queued_moderation: res.queued_moderation,
      images_queued: res.images_queued,
      image_sync_job_ids: res.image_sync_job_ids,
      status: res.run.status,
      processed_at: nowIso,
    },
  };
}

export async function processPartnerImageSyncJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<JobHandlerResult> {
  const partnerId = typeof payload.partner_id === 'string' ? payload.partner_id.trim() : '';
  if (!partnerId) {
    throw new Error('partner_image_sync requires payload.partner_id');
  }
  const partner = await getPartnerByIdScoped(env.DB, job.business_id, partnerId);
  const jobBranchId = job.branch_id || 'main';
  if (String(partner.branch_id || 'main') !== jobBranchId) {
    throw new Error('partner_image_sync job branch does not match its partner');
  }
  const itemIds = Array.isArray(payload.item_ids)
    ? payload.item_ids.slice(0, 5).map((v) => String(v))
    : undefined;
  const branchMeta = await env.DB.prepare(
    'SELECT is_default FROM branches WHERE business_id = ? AND id = ? LIMIT 1'
  )
    .bind(job.business_id, jobBranchId)
    .first<{ is_default: number }>();

  const res = await syncPartnerImagesToR2({
    env,
    businessId: job.business_id,
    branchId: jobBranchId,
    partnerId,
    itemIds,
    maxImages: 5,
    allowCanonicalMediaWrite: Number(branchMeta?.is_default ?? 0) === 1,
    actorUid: 'job:partner_image_sync',
    nowIso,
  });

  return {
    output: {
      handler: 'partner_image_sync',
      business_id: job.business_id,
      partner_id: partnerId,
      processed: res.processed,
      synced: res.synced,
      failed: res.failed,
      results: res.results,
      processed_at: nowIso,
    },
  };
}

export async function enqueueDuePartnerFeedSyncJobs(
  db: Env['DB'],
  nowIso: string
): Promise<D1Statement[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, sync_interval_minutes, last_feed_sync_at
       FROM partners
       WHERE status = 'ACTIVE'
         AND feed_format IN ('CSV', 'JSON', 'XML')
         AND feed_url IS NOT NULL
         AND TRIM(feed_url) != ''
       ORDER BY last_feed_sync_at ASC
       LIMIT 5`
    )
    .all<{
      id: string;
      business_id: string;
      branch_id: string;
      sync_interval_minutes: number;
      last_feed_sync_at: string | null;
    }>()
    .catch(() => ({ results: [] }));

  const nowMs = Date.parse(nowIso) || Date.now();
  const stmts: D1Statement[] = [];
  const duePartners: Array<{
    partner: NonNullable<typeof res.results>[number];
    idempotencyKey: string;
    jobId: string;
  }> = [];

  for (const partner of res.results || []) {
    const intervalMin = Math.max(5, Number(partner.sync_interval_minutes || 60));
    const lastMs = partner.last_feed_sync_at ? Date.parse(partner.last_feed_sync_at) : 0;
    const due =
      !partner.last_feed_sync_at ||
      !Number.isFinite(lastMs) ||
      nowMs - lastMs >= intervalMin * 60_000;
    if (!due) continue;

    const bucket = Math.floor(nowMs / (intervalMin * 60_000));
    const idempotencyKey = `pfeed:${partner.id}:${bucket}`;
    duePartners.push({
      partner,
      idempotencyKey,
      jobId: `job_pfeed_${partner.id}_${bucket}`.slice(0, 96),
    });
  }

  const alreadyQueuedKeys = new Set<string>();
  if (duePartners.length > 0) {
    const predicates = duePartners.map(() => '(business_id = ? AND idempotency_key = ?)').join(' OR ');
    const businessIds = [...new Set(duePartners.map(({ partner }) => partner.business_id))];
    const binds = [
      ...businessIds,
      ...duePartners.flatMap(({ partner, idempotencyKey }) => [
        partner.business_id,
        idempotencyKey,
      ]),
    ];
    const existingRes = await db
      .prepare(
        `SELECT business_id, idempotency_key
         FROM jobs
         WHERE business_id IN (${businessIds.map(() => '?').join(', ')})
           AND type = 'partner_feed_sync'
           AND (${predicates})
         LIMIT ${duePartners.length}`
      )
      .bind(...binds)
      .all<{ business_id: string; idempotency_key: string }>()
      .catch(() => null);

    if (existingRes) {
      for (const row of existingRes.results || []) {
        alreadyQueuedKeys.add(`${row.business_id}:${row.idempotency_key}`);
      }
    } else {
      // Preserve the previous fail-open behavior if the optional bulk existence
      // query is unavailable: retry each candidate and enqueue only if no row is found.
      for (const { partner, idempotencyKey } of duePartners) {
        const alreadyQueued = await db
          .prepare(
            `SELECT 1 AS exists_flag
             FROM jobs
             WHERE business_id = ?
               AND type = 'partner_feed_sync'
               AND idempotency_key = ?
             LIMIT 1`
          )
          .bind(partner.business_id, idempotencyKey)
          .first<{ exists_flag: number }>()
          .catch(() => null);
        if (alreadyQueued) {
          alreadyQueuedKeys.add(`${partner.business_id}:${idempotencyKey}`);
        }
      }
    }
  }

  for (const { partner, idempotencyKey, jobId } of duePartners) {
    if (alreadyQueuedKeys.has(`${partner.business_id}:${idempotencyKey}`)) continue;
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'partner_feed_sync', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        )
        .bind(
          jobId,
          partner.business_id,
          partner.branch_id || 'main',
          JSON.stringify({ partner_id: partner.id }),
          nowIso,
          idempotencyKey,
          nowIso,
          nowIso
        )
    );
  }

  return stmts;
}
