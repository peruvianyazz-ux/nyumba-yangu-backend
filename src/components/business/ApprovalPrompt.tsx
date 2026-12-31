import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.ts';
import { setApprovalPrompter, type ApprovalNeed } from '../../lib/tillApproval.ts';

export const TILL_ACTION_LABELS: Record<ApprovalNeed['action'], string> = {
  line_void: 'Reduce or delete a sale',
  credit_note: 'Credit note (refund)',
  cash_drop: 'Safe drop',
  price_override: 'Sell below list price',
};

const field = 'w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900';

/** A supervisor approves on the cashier's screen; the cashier stays signed in. */
export const ApprovalPrompt: React.FC = () => {
  const [need, setNeed] = useState<ApprovalNeed | null>(null);
  const [companyId, setCompanyId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const resolver = useRef<((grantId: string | null) => void) | null>(null);

  const finish = (grantId: string | null) => {
    resolver.current?.(grantId);
    resolver.current = null;
    setNeed(null);
    setCompanyId('');
    setPassword('');
    setError('');
    setBusy(false);
  };

  useEffect(() => {
    setApprovalPrompter((next) => new Promise((resolve) => {
      resolver.current?.(null);
      resolver.current = resolve;
      setNeed(next);
    }));
    return () => {
      setApprovalPrompter(null);
      resolver.current?.(null);
    };
  }, []);

  if (!need) return null;

  const approve = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.requestTillApproval(need.token, {
        action: need.action,
        terminal_id: need.terminalId,
        amount_minor: need.amountMinor,
        branch_id: need.branchId,
        approver_company_id: companyId.trim(),
        approver_password: password,
      });
      finish(res.approval_grant_id);
    } catch (err) {
      setPassword('');
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Could not approve. Try again.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="till-approval-title"
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-3 sm:items-center"
      onKeyDown={(e) => { if (e.key === 'Escape') finish(null); }}
    >
      <form onSubmit={approve} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-4 text-slate-900">
        <h2 id="till-approval-title" className="text-base font-semibold">Supervisor approval</h2>
        <p className="text-sm text-slate-600">
          {TILL_ACTION_LABELS[need.action]} · KSh {(need.amountMinor / 100).toLocaleString('en-KE')}
        </p>
        <label className="block text-xs font-semibold">
          Supervisor company ID
          <input autoFocus autoCapitalize="characters" autoComplete="off" required value={companyId}
            onChange={(e) => setCompanyId(e.target.value)} className={field} />
        </label>
        <label className="block text-xs font-semibold">
          Password
          <input type="password" autoComplete="off" required value={password}
            onChange={(e) => setPassword(e.target.value)} className={field} />
        </label>
        {error && <p role="alert" className="text-xs font-semibold text-red-700">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => finish(null)} className="min-h-[44px] rounded-xl border border-slate-300 text-sm font-semibold">Cancel</button>
          <button type="submit" disabled={busy} className="min-h-[44px] rounded-xl bg-slate-900 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? 'Checking…' : 'Approve'}
          </button>
        </div>
      </form>
    </div>
  );
};
