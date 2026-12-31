import React, { useEffect, useState } from 'react';
import { api, type TillApprovalSetting } from '../../lib/api.ts';
import { TILL_ACTION_LABELS } from './ApprovalPrompt.tsx';

/** Which till actions need a supervisor, and above what amount. */
export const ApprovalSettings: React.FC<{ token: string | null }> = ({ token }) => {
  const [rows, setRows] = useState<TillApprovalSetting[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getTillApprovalSettings(token)
      .then((res) => setRows(res.settings))
      .catch(() => setError('Could not load approval settings.'));
  }, [token]);

  const save = async (next: TillApprovalSetting) => {
    setError('');
    try {
      setRows((await api.saveTillApprovalSetting(token, next)).settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  return (
    <section aria-label="Till approvals" className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3">
      <h3 className="text-xs font-semibold text-slate-900">Till approvals</h3>
      {error && <p role="alert" className="text-xs font-semibold text-red-700">{error}</p>}
      {rows?.map((row) => (
        <div key={row.action} className="space-y-1">
          <label className="flex min-h-[44px] items-center justify-between gap-3 text-xs font-semibold text-slate-800">
            {TILL_ACTION_LABELS[row.action]}
            <input type="checkbox" className="h-5 w-5" checked={row.required}
              onChange={(e) => void save({ ...row, required: e.target.checked })} />
          </label>
          {row.required && (
            <label className="flex items-center gap-2 text-xs text-slate-600">
              Only above KSh
              <input type="number" min={0} inputMode="numeric" defaultValue={row.above_minor / 100}
                onBlur={(e) => void save({ ...row, above_minor: Math.max(0, Math.round(Number(e.target.value) * 100) || 0) })}
                className="min-h-[44px] w-28 rounded-xl border border-slate-300 bg-white px-3" />
            </label>
          )}
        </div>
      ))}
    </section>
  );
};
