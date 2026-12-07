import { DEFAULT_SCHEDULED_CLAIM_LIMIT } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import { D1JobBus } from './d1JobBus.ts';
import { createDefaultJobHandlers, executeJobIdempotently } from './handlers.ts';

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
      `SELECT id, business_id, branch_id, next_run_date
       FROM recurring_journal_templates
       WHERE active = 1 AND next_run_date <= ?
       ORDER BY next_run_date ASC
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

    const dueSchedLines = await env.DB.prepare(
      `SELECT l.id AS line_id, l.schedule_id, l.business_id, l.release_date, s.branch_id
       FROM accounting_schedule_lines l
       JOIN accounting_schedules s
         ON s.id = l.schedule_id AND s.business_id = l.business_id
       WHERE s.status = 'ACTIVE' AND l.status = 'PENDING' AND l.release_date <= ?
       ORDER BY l.release_date ASC
       LIMIT 10`
    )
      .bind(todayDate)
      .all<{
        line_id: string;
        schedule_id: string;
        business_id: string;
        release_date: string;
        branch_id: string;
      }>()
      .catch(() => ({ results: [] }));

    for (const sl of dueSchedLines.results || []) {
      const idemKey = `srel:${sl.schedule_id}:${sl.line_id}`;
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'schedule_release', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        ).bind(
          `job_srel_${sl.line_id}`.slice(0, 96),
          sl.business_id,
          sl.branch_id || 'main',
          JSON.stringify({
            schedule_id: sl.schedule_id,
            line_id: sl.line_id,
            as_of_date: sl.release_date,
          }),
          nowIso,
          idemKey,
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
      const depAutoRes = await env.DB.prepare(
        `SELECT s.business_id, COALESCE(b.default_branch_id, 'main') AS default_branch_id
         FROM fixed_asset_settings s
         LEFT JOIN businesses b ON b.id = s.business_id
         WHERE s.auto_monthly_dep_job = 1
           AND NOT EXISTS (
             SELECT 1 FROM jobs j
             WHERE j.business_id = s.business_id
               AND j.type = 'fixed_asset_depreciation'
               AND j.idempotency_key = ?
           )
         LIMIT 10`
      )
        .bind(`monthly_fa_dep:${periodYm}`)
        .all<{ business_id: string; default_branch_id: string }>()
        .catch(() => ({ results: [] as { business_id: string; default_branch_id: string }[] }));

      for (const faBiz of depAutoRes.results || []) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO jobs (
              id, business_id, branch_id, type, payload, status, attempts, max_attempts,
              next_run_at, idempotency_key, last_error, created_at, updated_at
            ) VALUES (?, ?, ?, 'fixed_asset_depreciation', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
          ).bind(
            `job_fadep_${faBiz.business_id}_${periodYm}`.slice(0, 96),
            faBiz.business_id,
            faBiz.default_branch_id || 'main',
            JSON.stringify({ period_ym: periodYm }),
            nowIso,
            `monthly_fa_dep:${periodYm}`,
            nowIso,
            nowIso
          )
        );
      }
    }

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
  const bus = new D1JobBus(env.DB);
  const handlers = createDefaultJobHandlers();
  const nowIso = opts?.nowIso || new Date().toISOString();
  await enqueueNightlyAccountingJobs(env, nowIso, opts?.forceNightlyIntegrity);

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

  for (const job of claimedJobs) {
    try {
      const execRes = await executeJobIdempotently({
        env,
        job,
        handlers,
        nowIso,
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
