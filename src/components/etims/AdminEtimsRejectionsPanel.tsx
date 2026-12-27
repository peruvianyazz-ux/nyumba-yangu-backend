import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, RotateCcw, ShieldAlert, XCircle } from 'lucide-react';
import { etimsApi, type AdminEtimsRejectionRow } from '../../lib/etimsApi.ts';

interface AdminEtimsRejectionsPanelProps {
  sessionToken: string;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

function fmtMinor(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const AdminEtimsRejectionsPanel: React.FC<AdminEtimsRejectionsPanelProps> = ({
  sessionToken,
  onNotify,
}) => {
  const [rows, setRows] = useState<AdminEtimsRejectionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [resolutionFilter, setResolutionFilter] = useState('OPEN');
  const [noteById, setNoteById] = useState<Record<string, string>>({});

  const loadRejections = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await etimsApi.listAdminRejections(sessionToken, {
        status: statusFilter || undefined,
        resolution_status: resolutionFilter || undefined,
      });
      setRows(res.rejections || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load eTIMS rejections', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, statusFilter, resolutionFilter, onNotify]);

  useEffect(() => {
    void loadRejections();
  }, [loadRejections]);

  const handleAction = async (id: string, action: 'resolve' | 'requeue' | 'ignore') => {
    setBusyId(id);
    try {
      const note =
        (noteById[id] || '').trim() ||
        (action === 'requeue'
          ? 'Requeued for eTIMS transmission by platform admin'
          : action === 'ignore'
            ? 'Superseded / archived by platform admin'
            : 'Resolved with merchant');
      await etimsApi.resolveAdminRejection(sessionToken, id, {
        action,
        resolution_note: note,
      });
      onNotify(`Updated rejection ${id} (${action}).`);
      await loadRejections();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update rejection', 'err');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-red-50 text-[#D92B2B] flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Platform-Wide KRA eTIMS Rejections &amp; Retries
            </h3>
            <p className="text-xs text-slate-500">
              Audit rejected or retrying eTIMS submissions across businesses with KRA result codes and resolution actions.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MazeSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            <option value="">Rejected + Retrying</option>
            <option value="rejected">Rejected Only</option>
            <option value="retrying">Retrying Only</option>
          </MazeSelect>
          <MazeSelect
            value={resolutionFilter}
            onChange={(e) => setResolutionFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            <option value="">All Resolutions</option>
            <option value="OPEN">Open</option>
            <option value="RESOLVED">Resolved</option>
            <option value="IGNORED">Ignored</option>
          </MazeSelect>
          <button
            type="button"
            onClick={() => void loadRejections()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-3">Business</th>
                <th className="py-2.5 px-3">Receipt / Inv</th>
                <th className="py-2.5 px-3">Status &amp; Attempts</th>
                <th className="py-2.5 px-3">KRA Code &amp; Rejection Reason</th>
                <th className="py-2.5 px-3">Amount / VAT</th>
                <th className="py-2.5 px-3">Resolution Note &amp; Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{r.shop_name}</div>
                    <div className="font-mono text-[10px] text-slate-500">{r.business_id}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <div className="font-semibold text-slate-900">{r.receipt_no || r.receipt_id}</div>
                    <div className="text-[10px] text-slate-500">
                      #{r.invc_no} · {r.doc_kind} · {r.sales_date}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                        r.status === 'rejected'
                          ? 'bg-red-50 text-[#D92B2B] border-red-200'
                          : 'bg-orange-50 text-orange-800 border-orange-200'
                      }`}
                    >
                      <XCircle className="w-3 h-3" />
                      {r.status}
                    </span>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {r.attempts}/{r.max_attempts} · {r.resolution_status}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 max-w-[260px]">
                    <div className="font-mono font-bold text-[#D92B2B]">
                      {r.kra_result_cd ? `Code ${r.kra_result_cd}` : 'Validation / Transport Error'}
                    </div>
                    <div className="text-[11px] text-slate-700 break-words">
                      {r.rejection_reason || r.kra_result_msg || 'No error detail recorded'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums">
                    <div>{fmtMinor(r.total_minor)}</div>
                    <div className="text-[10px] text-slate-500">VAT: {fmtMinor(r.tax_minor)}</div>
                  </td>
                  <td className="py-2.5 px-3 space-y-1.5 min-w-[240px]">
                    <input
                      type="text"
                      value={noteById[r.id] ?? r.resolution_note ?? ''}
                      onChange={(e) =>
                        setNoteById((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      placeholder="Resolution note..."
                      className="w-full rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleAction(r.id, 'requeue')}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-2 py-1 text-[10px] font-semibold hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Requeue
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleAction(r.id, 'resolve')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white px-2 py-1 text-[10px] font-semibold hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Resolve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleAction(r.id, 'ignore')}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Ignore
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No matching eTIMS rejections or retrying submissions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
