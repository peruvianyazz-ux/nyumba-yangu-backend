import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import type { BrandRequest } from '../../shared/taxonomy/types.ts';

/** Platform admin: approve or reject brands that businesses ask to verify. */
export const BrandRequestsPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [requests, setRequests] = useState<BrandRequest[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => api.adminBrandRequests(token).then((r) => setRequests(r.requests)).catch((e: Error) => setError(e.message)),
    [token]
  );
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (request: BrandRequest, action: 'approve' | 'reject') => {
    setBusy(true);
    setError('');
    try {
      await api.adminDecideBrand(token, request.request_id, action, names[request.request_id]);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!requests.length && !error) return null;
  return (
    <section className="bg-white rounded-[8px] border border-slate-200 p-4 space-y-3">
      <h3 className="text-sm font-semibold text-slate-900">Brands to verify</h3>
      {error && <p className="text-xs text-slate-900" role="alert">{error}</p>}
      <ul className="space-y-3">
        {requests.map((r) => (
          <li key={r.request_id} className="flex flex-wrap items-center gap-2">
            <label className="flex-1 min-w-[180px]">
              <span className="sr-only">Official spelling of {r.proposed_name}</span>
              <input
                value={names[r.request_id] ?? r.proposed_name}
                maxLength={60}
                onChange={(e) => setNames({ ...names, [r.request_id]: e.target.value })}
                className="w-full min-h-[44px] rounded-[8px] border border-slate-300 px-3 text-base"
              />
            </label>
            <button type="button" disabled={busy} onClick={() => void decide(r, 'approve')} className="min-h-[44px] rounded-[8px] bg-[#141414] px-4 text-sm font-semibold text-white disabled:opacity-60">
              Approve
            </button>
            <button type="button" disabled={busy} onClick={() => void decide(r, 'reject')} className="min-h-[44px] rounded-[8px] border border-[#141414] px-4 text-sm font-semibold disabled:opacity-60">
              Reject
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
