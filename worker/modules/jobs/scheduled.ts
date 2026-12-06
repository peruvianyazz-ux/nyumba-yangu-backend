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

export async function runScheduledJobsBatch(
  env: Env,
  opts?: { maxJobs?: number; workerId?: string; nowIso?: string }
): Promise<ScheduledJobsRunSummary> {
  const bus = new D1JobBus(env.DB);
  const handlers = createDefaultJobHandlers();
  const nowIso = opts?.nowIso || new Date().toISOString();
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
