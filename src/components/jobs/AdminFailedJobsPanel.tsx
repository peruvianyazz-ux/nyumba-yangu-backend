import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  RefreshCw,
  RotateCcw,
  Skull,
} from 'lucide-react';
import { ApiHttpError } from '../../lib/api.ts';
import { jobsApi } from '../../lib/jobsApi.ts';
import { JOB_TYPES, type JobRecord, type JobType } from '../../shared/jobs/types.ts';

interface AdminFailedJobsPanelProps {
  sessionToken: string | null;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

function formatIsoShort(iso?: string | null): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 19);
}

function truncatePayload(raw: string): string {
  if (!raw) return '{}';
  return raw.length > 140 ? `${raw.slice(0, 140)}…` : raw;
}

export const AdminFailedJobsPanel: React.FC<AdminFailedJobsPanelProps> = ({
  sessionToken,
  onNotify,
}) => {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [counts, setCounts] = useState<{ total: number; dead_letter: number; failed: number }>({
    total: 0,
    dead_letter: 0,
    failed: 0,
  });
  const [statusFilter, setStatusFilter] = useState<'all_failed' | 'dead_letter' | 'failed'>(
    'all_failed'
  );
  const [typeFilter, setTypeFilter] = useState<'all' | JobType>('all');
  const [businessFilter, setBusinessFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [runningBatch, setRunningBatch] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [workerUnavailable, setWorkerUnavailable] = useState(false);

  const loadFailedJobs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await jobsApi.listAdminFailedJobs(
        {
          status: statusFilter,
          type: typeFilter,
          businessId: businessFilter,
          limit: 100,
        },
        sessionToken
      );
      setJobs(res.jobs || []);
      setCounts(
        res.counts || {
          total: (res.jobs || []).length,
          dead_letter: (res.jobs || []).filter((j) => j.status === 'dead_letter').length,
          failed: (res.jobs || []).filter((j) => j.status === 'failed').length,
        }
      );
      setWorkerUnavailable(false);
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 501) {
        setWorkerUnavailable(true);
        setJobs([]);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load failed jobs.');
      }
    } finally {
      setLoading(false);
    }
  }, [businessFilter, sessionToken, statusFilter, typeFilter]);

  useEffect(() => {
    void loadFailedJobs();
  }, [loadFailedJobs]);

  const handleRetry = async (job: JobRecord) => {
    setRetryingId(job.id);
    try {
      await jobsApi.retryAdminJob(job.id, sessionToken);
      onNotify?.(`Job ${job.id} (${job.type}) re-queued for immediate execution.`, 'ok');
      await loadFailedJobs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Retry request failed.';
      onNotify?.(msg, 'err');
    } finally {
      setRetryingId(null);
    }
  };

  const handleRunDue = async () => {
    setRunningBatch(true);
    try {
      const res = await jobsApi.runDueJobsBatch(5, sessionToken);
      const s = res.summary;
      onNotify?.(
        `Processed ${s.claimed} due jobs: ${s.completed} completed, ${s.retried} retried, ${s.dead_lettered} dead-lettered.`,
        'ok'
      );
      await loadFailedJobs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to run due jobs.';
      onNotify?.(msg, 'err');
    } finally {
      setRunningBatch(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Background Jobs &amp; Dead-Letter Queue
          </h3>
          <p className="text-[11px] text-slate-500">
            Failed and dead-letter jobs across eTIMS, notifications, reports, stock sync, affiliate reconciliation, and forecasts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunDue()}
            disabled={runningBatch || workerUnavailable}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {runningBatch ? 'Running…' : 'Run Due Batch (5)'}
          </button>
          <button
            type="button"
            onClick={() => void loadFailedJobs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Summary & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Total Attention Needed
          </p>
          <p className="text-xl font-bold text-slate-900 mt-1">{counts.total}</p>
        </div>
        <div className="bg-white rounded-2xl border border-red-200 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-red-700 flex items-center gap-1">
            <Skull className="w-3.5 h-3.5" />
            Dead-Letter (Exhausted)
          </p>
          <p className="text-xl font-bold text-red-700 mt-1">{counts.dead_letter}</p>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            Failed (Retrying Backoff)
          </p>
          <p className="text-xl font-bold text-amber-800 mt-1">{counts.failed}</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-2.5">
        <MazeSelect
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'all_failed' | 'dead_letter' | 'failed')
          }
          aria-label="Filter by job status"
          className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
        >
          <option value="all_failed">All Failed &amp; Dead-Letter</option>
          <option value="dead_letter">Dead-Letter Only</option>
          <option value="failed">Retrying (Failed) Only</option>
        </MazeSelect>

        <MazeSelect
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | JobType)}
          aria-label="Filter by job type"
          className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
        >
          <option value="all">All Job Types</option>
          {JOB_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </MazeSelect>

        <input
          type="text"
          value={businessFilter}
          onChange={(e) => setBusinessFilter(e.target.value)}
          placeholder="Filter by business_id…"
          className="min-h-[36px] flex-1 min-w-[180px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
        />
      </div>

      {workerUnavailable && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Cloudflare Worker v2 Queue Runtime Offline</p>
            <p className="mt-0.5">
              Start the Worker locally with <code className="font-mono">npm run dev:worker</code> to inspect and retry D1 background jobs.
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {!loading && !workerUnavailable && jobs.length === 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-900">No failed or dead-letter jobs</p>
          <p className="text-xs text-slate-500 mt-1">
            All background queues are healthy for the selected filters.
          </p>
        </div>
      )}

      {jobs.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 px-3">Job &amp; Type</th>
                  <th className="py-2.5 px-3">Business</th>
                  <th className="py-2.5 px-3">Status / Attempts</th>
                  <th className="py-2.5 px-3">Next Run</th>
                  <th className="py-2.5 px-3">Last Error &amp; Payload</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job) => {
                  const isDlq = job.status === 'dead_letter';
                  const busy = retryingId === job.id;
                  return (
                    <tr key={job.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3">
                        <div className="font-mono font-semibold text-slate-900">{job.type}</div>
                        <div className="font-mono text-[10px] text-slate-500 mt-0.5">{job.id}</div>
                        <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                          key: {job.idempotency_key}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-700">
                        <div>{job.business_id}</div>
                        <div className="text-[10px] text-slate-400">branch: {job.branch_id}</div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                            isDlq
                              ? 'bg-red-100 text-red-800 border border-red-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {job.status}
                        </span>
                        <div className="font-mono text-[11px] text-slate-600 mt-1">
                          {job.attempts} / {job.max_attempts} attempts
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        <div>{formatIsoShort(job.next_run_at)}</div>
                        <div className="text-[10px] text-slate-400">
                          upd: {formatIsoShort(job.updated_at)}
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-sm">
                        <p className="text-red-700 font-medium break-words">
                          {job.last_error || 'No error message recorded'}
                        </p>
                        <pre className="mt-1 font-mono text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-1.5 overflow-x-auto">
                          {truncatePayload(job.payload)}
                        </pre>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleRetry(job)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                          {busy ? 'Retrying…' : 'Retry'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
