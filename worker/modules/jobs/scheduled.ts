import { DEFAULT_SCHEDULED_CLAIM_LIMIT } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import { D1JobBus } from './d1JobBus.ts';
import { createDefaultJobHandlers, executeJobIdempotently, loadExistingJobExecutions } from './handlers.ts';
import { escalateDueWorkflowsD1 } from '../workflows/service.ts';
import { ensureV2Schema } from '../_shared/v2SchemaBootstrap.ts';
import { enqueueMonthlyModelBacktestJobs } from '../modelGovernance/monthlyBacktestJob.ts';
import { enqueuePeriodicPriceAlertEvalJobs } from '../priceIntelligence/alertJob.ts';
import { enqueueDuePartnerFeedSyncJobs } from '../partnerAffiliate/jobs.ts';

export interface ScheduledJobsRunSummary {
  claimed: number;
  completed: number;
  deduplicated: number;
  retried: number;
  dead_lettered: number;
}

async function enqueueNightlyAccountingJobs(
  env: Env,
  nowIso: string,
  forceNightly?: boolean
): Promise<void> {
  const todayDate = nowIso.slice(0, 10);
  const eatHour = (new Date(nowIso).getUTCHours() + 3) % 24;
  const inNightlyWindow = forceNightly || (eatHour >= 0 && eatHour < 5);

  try {
    const dueTemplates = await env.DB.prepare(
      `SELECT t.id, t.business_id, t.branch_id, t.next_run_date
       FROM recurring_journal_templates t
       WHERE t.active = 1
         AND t.next_run_date <= ?
         AND NOT EXISTS (
           SELECT 1 FROM jobs j
           WHERE j.business_id = t.business_id
             AND j.type = 'recurring_journal'
             AND j.idempotency_key = ('rec:' || t.id || ':' || t.next_run_date)
         )
       ORDER BY t.next_run_date ASC
       LIMIT 10`
    )
      .bind(todayDate)
      .all<{ id: string; business_id: string; branch_id: string; next_run_date: string }>();

    const stmts = [];
    for (const tpl of dueTemplates.results || []) {
      const idempotencyKey = `rec:${tpl.id}:${tpl.next_run_date}`;
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'recurring_journal', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        ).bind(
          `job_rec_${tpl.id}_${tpl.next_run_date}`.slice(0, 96),
          tpl.business_id,
          tpl.branch_id || 'main',
          JSON.stringify({ template_id: tpl.id, run_date: tpl.next_run_date }),
          nowIso,
          idempotencyKey,
          nowIso,
          nowIso
        )
      );
    }

    if (inNightlyWindow) {
      const bizRes = await env.DB.prepare(
        `SELECT b.id AS business_id, b.default_branch_id
         FROM businesses b
         WHERE b.status = 'ACTIVE'
           AND NOT EXISTS (
             SELECT 1 FROM jobs j
             WHERE j.business_id = b.id
               AND j.type = 'gl_integrity_check'
               AND j.idempotency_key = ?
           )
         LIMIT 10`
      )
        .bind(`nightly_gl:${todayDate}`)
        .all<{ business_id: string; default_branch_id: string }>();

      for (const biz of bizRes.results || []) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO jobs (
              id, business_id, branch_id, type, payload, status, attempts, max_attempts,
              next_run_at, idempotency_key, last_error, created_at, updated_at
            ) VALUES (?, ?, ?, 'gl_integrity_check', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
          ).bind(
            `job_gl_${biz.business_id}_${todayDate}`.slice(0, 96),
            biz.business_id,
            biz.default_branch_id || 'main',
            JSON.stringify({ period_ym: todayDate.slice(0, 7), repair: false }),
            nowIso,
            `nightly_gl:${todayDate}`,
            nowIso,
            nowIso
          )
        );
      }

      const periodYm = todayDate.slice(0, 7);
      const depIdemKey = `monthly_dep:${periodYm}`;
      const depBizRes = await env.DB.prepare(
        `SELECT DISTINCT business_id, branch_id FROM (
           SELECT * FROM (
             SELECT DISTINCT fa.business_id, fa.branch_id
             FROM fixed_assets fa
             WHERE fa.status IN ('ACTIVE', 'IMPAIRED')
               AND fa.last_depreciated_ym IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM jobs j
                 WHERE j.business_id = fa.business_id
                   AND j.type = 'fixed_asset_depreciation'
                   AND j.idempotency_key = ?
               )
             LIMIT 10
           )
           UNION ALL
           SELECT * FROM (
             SELECT DISTINCT fa.business_id, fa.branch_id
             FROM fixed_assets fa
             WHERE fa.status IN ('ACTIVE', 'IMPAIRED')
               AND fa.last_depreciated_ym < ?
               AND NOT EXISTS (
                 SELECT 1 FROM jobs j
                 WHERE j.business_id = fa.business_id
                   AND j.type = 'fixed_asset_depreciation'
                   AND j.idempotency_key = ?
               )
             LIMIT 10
           )
           UNION ALL
           SELECT * FROM (
             SELECT DISTINCT fa.business_id, fa.branch_id
             FROM fixed_assets fa
             WHERE fa.status IN ('ACTIVE', 'IMPAIRED')
               AND fa.last_depreciated_ym > ?
               AND NOT EXISTS (
                 SELECT 1 FROM jobs j
                 WHERE j.business_id = fa.business_id
                   AND j.type = 'fixed_asset_depreciation'
                   AND j.idempotency_key = ?
               )
             LIMIT 10
           )
         )
         LIMIT 10`
      )
        .bind(depIdemKey, periodYm, depIdemKey, periodYm, depIdemKey)
        .all<{ business_id: string; branch_id: string }>()
        .catch(() => ({ results: [] as { business_id: string; branch_id: string }[] }));

      for (const faBiz of depBizRes.results || []) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO jobs (
              id, business_id, branch_id, type, payload, status, attempts, max_attempts,
              next_run_at, idempotency_key, last_error, created_at, updated_at
            ) VALUES (?, ?, ?, 'fixed_asset_depreciation', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
          ).bind(
            `job_dep_${faBiz.business_id}_${periodYm}`.slice(0, 96),
            faBiz.business_id,
            faBiz.branch_id || 'main',
            JSON.stringify({ period_ym: periodYm }),
            nowIso,
            `monthly_dep:${periodYm}`,
            nowIso,
            nowIso
          )
        );
      }
    }

    const dueSchedRes = await env.DB.prepare(
      `SELECT l.id AS line_id, l.schedule_id, l.business_id, s.branch_id, l.release_date
       FROM accounting_schedule_lines l
       JOIN accounting_schedules s
         ON s.id = l.schedule_id AND s.business_id = l.business_id
       WHERE l.status = 'PENDING'
         AND s.status = 'ACTIVE'
         AND l.release_date <= ?
         AND NOT EXISTS (
           SELECT 1 FROM jobs j
           WHERE j.business_id = l.business_id
             AND j.type = 'schedule_release'
             AND j.idempotency_key = ('sched_line:' || l.id)
         )
       ORDER BY l.release_date ASC
       LIMIT 10`
    )
      .bind(todayDate)
      .all<{
        line_id: string;
        schedule_id: string;
        business_id: string;
        branch_id: string;
        release_date: string;
      }>()
      .catch(() => ({
        results: [] as Array<{
          line_id: string;
          schedule_id: string;
          business_id: string;
          branch_id: string;
          release_date: string;
        }>,
      }));

    for (const ln of dueSchedRes.results || []) {
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'schedule_release', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        ).bind(
          `job_srel_${ln.line_id}`.slice(0, 96),
          ln.business_id,
          ln.branch_id || 'main',
          JSON.stringify({
            as_of_date: todayDate,
            schedule_id: ln.schedule_id,
            line_id: ln.line_id,
          }),
          nowIso,
          `sched_line:${ln.line_id}`,
          nowIso,
          nowIso
        )
      );
    }

    const currentPeriodYm = todayDate.slice(0, 7);
    const currentDay = Math.max(1, Math.min(31, Number(todayDate.slice(8, 10) || '1')));
    const rentIdemKey = `re_rent_sched:${currentPeriodYm}`;
    const monthStartDate = `${currentPeriodYm}-01`;
    const dueRentBizRes = await env.DB.prepare(
      `SELECT DISTINCT business_id, branch_id FROM (
         SELECT * FROM (
           SELECT DISTINCT l.business_id, l.branch_id
           FROM re_leases l
           WHERE l.status = 'ACTIVE'
             AND l.last_billed_period_ym IS NULL
             AND l.billing_day <= ?
             AND l.start_date <= ?
             AND l.end_date >= ?
             AND NOT EXISTS (
               SELECT 1 FROM jobs j
               WHERE j.business_id = l.business_id
                 AND j.type = 'real_estate_rent_invoicing'
                 AND j.idempotency_key = ?
             )
           LIMIT 10
         )
         UNION ALL
         SELECT * FROM (
           SELECT DISTINCT l.business_id, l.branch_id
           FROM re_leases l
           WHERE l.status = 'ACTIVE'
             AND l.last_billed_period_ym < ?
             AND l.billing_day <= ?
             AND l.start_date <= ?
             AND l.end_date >= ?
             AND NOT EXISTS (
               SELECT 1 FROM jobs j
               WHERE j.business_id = l.business_id
                 AND j.type = 'real_estate_rent_invoicing'
                 AND j.idempotency_key = ?
             )
           LIMIT 10
         )
         UNION ALL
         SELECT * FROM (
           SELECT DISTINCT l.business_id, l.branch_id
           FROM re_leases l
           WHERE l.status = 'ACTIVE'
             AND l.last_billed_period_ym > ?
             AND l.billing_day <= ?
             AND l.start_date <= ?
             AND l.end_date >= ?
             AND NOT EXISTS (
               SELECT 1 FROM jobs j
               WHERE j.business_id = l.business_id
                 AND j.type = 'real_estate_rent_invoicing'
                 AND j.idempotency_key = ?
             )
           LIMIT 10
         )
       )
       LIMIT 10`
    )
      .bind(
        currentDay,
        todayDate,
        monthStartDate,
        rentIdemKey,
        currentPeriodYm,
        currentDay,
        todayDate,
        monthStartDate,
        rentIdemKey,
        currentPeriodYm,
        currentDay,
        todayDate,
        monthStartDate,
        rentIdemKey
      )
      .all<{ business_id: string; branch_id: string }>()
      .catch(() => ({ results: [] as Array<{ business_id: string; branch_id: string }> }));

    for (const rentBiz of dueRentBizRes.results || []) {
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'real_estate_rent_invoicing', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        ).bind(
          `job_rerent_${rentBiz.business_id}_${currentPeriodYm}`.slice(0, 96),
          rentBiz.business_id,
          rentBiz.branch_id || 'main',
          JSON.stringify({
            period_ym: currentPeriodYm,
            issue_date: todayDate,
            respect_billing_day: true,
          }),
          nowIso,
          `re_rent_sched:${currentPeriodYm}`,
          nowIso,
          nowIso
        )
      );
    }

    const monthlyBacktestStmts = await enqueueMonthlyModelBacktestJobs(
      env.DB,
      nowIso,
      forceNightly
    );
    stmts.push(...monthlyBacktestStmts);

    const priceAlertStmts = await enqueuePeriodicPriceAlertEvalJobs(env.DB, nowIso);
    stmts.push(...priceAlertStmts);

    const partnerFeedStmts = await enqueueDuePartnerFeedSyncJobs(env.DB, nowIso);
    stmts.push(...partnerFeedStmts);

    if (stmts.length > 0) {
      if (typeof env.DB.batch === 'function') {
        await env.DB.batch(stmts);
      } else {
        for (const s of stmts) await s.run();
      }
    }
  } catch (err) {
    console.error('[jobs/scheduled] failed to enqueue accounting schedules', err);
  }
}

export async function runScheduledJobsBatch(
  env: Env,
  opts?: { maxJobs?: number; workerId?: string; nowIso?: string; forceNightlyIntegrity?: boolean }
): Promise<ScheduledJobsRunSummary> {
  if (env?.DB) {
    await ensureV2Schema(env.DB, env);
  }
  const bus = new D1JobBus(env.DB);
  const handlers = createDefaultJobHandlers();
  const nowIso = opts?.nowIso || new Date().toISOString();
  await enqueueNightlyAccountingJobs(env, nowIso, opts?.forceNightlyIntegrity);
  await escalateDueWorkflowsD1({
    db: env.DB,
    actorUid: 'scheduler',
    actorRole: 'admin',
    nowIso,
    limit: 10,
  }).catch((err) => console.error('[jobs/scheduled] workflow escalation error', err));

  const maxJobs = Math.max(
    1,
    Math.min(10, Math.trunc(Number(opts?.maxJobs || DEFAULT_SCHEDULED_CLAIM_LIMIT)))
  );
  const workerId = opts?.workerId || `sched_${Date.now().toString(36)}`;

  let claimedJobs;
  try {
    claimedJobs = await bus.claimDueJobs({ limit: maxJobs, workerId, nowIso });
  } catch (err) {
    console.error('[jobs/scheduled] failed to claim due jobs', err);
    return {
      claimed: 0,
      completed: 0,
      deduplicated: 0,
      retried: 0,
      dead_lettered: 0,
    };
  }

  const summary: ScheduledJobsRunSummary = {
    claimed: claimedJobs.length,
    completed: 0,
    deduplicated: 0,
    retried: 0,
    dead_lettered: 0,
  };

  // The claim window is bounded to 10 jobs. Resolve their prior execution
  // markers with one composite-key read instead of one SELECT per job.
  let existingExecutions: Awaited<ReturnType<typeof loadExistingJobExecutions>> | undefined;
  if (claimedJobs.length > 0) {
    try {
      existingExecutions = await loadExistingJobExecutions(env.DB, claimedJobs);
    } catch (err) {
      // Preserve the standalone per-job lookup as a safe fallback if prefetch fails.
      console.warn('[jobs/scheduled] execution-marker prefetch failed; using per-job checks', err);
    }
  }

  for (const job of claimedJobs) {
    try {
      const execRes = await executeJobIdempotently({
        env,
        job,
        handlers,
        nowIso,
        existingExecutions,
      });
      await bus.markCompleted({
        job,
        output: execRes.output,
        extraStatements: execRes.statements,
        nowIso,
      });
      summary.completed += 1;
      if (execRes.skipped_duplicate) {
        summary.deduplicated += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const transition = await bus.markFailedOrDeadLetter({
        job,
        errorMessage: msg,
        nowMs: Date.parse(nowIso) || Date.now(),
      });
      if (transition.status === 'dead_letter') {
        summary.dead_lettered += 1;
      } else {
        summary.retried += 1;
      }
    }
  }

  return summary;
}
