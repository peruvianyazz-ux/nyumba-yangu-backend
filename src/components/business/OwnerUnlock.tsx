import React, { useState } from 'react';
import { api } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';

/** Shown when a sign-in is paused. Only the owner's own company ID gets a code. */
export const OwnerUnlock: React.FC<{ token: string | null; companyId: string; onUnlocked: () => void }> = ({ token, companyId, onUnlocked }) => {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await step(); } catch (err) { setError(err instanceof Error ? err.message : t('signin.error.other')); }
    setBusy(false);
  };

  return (
    <div className="space-y-2 rounded-[16px] border border-[var(--maze-border)] p-3 text-sm">
      {!email ? (
        <button type="button" disabled={busy} className="w-full min-h-[44px] underline"
          onClick={() => void run(async () => setEmail((await api.requestOwnerUnlock(token, companyId)).email))}>
          {t('signin.unlock.send')}
        </button>
      ) : (
        <>
          <label className="block">
            {t('signin.unlock.code')} {email}
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-[var(--maze-border)] bg-transparent px-3" />
          </label>
          <button type="button" disabled={busy || code.trim().length !== 6} className="w-full min-h-[44px] rounded-full border border-[var(--maze-border)] disabled:opacity-60"
            onClick={() => void run(async () => { await api.confirmOwnerUnlock(token, companyId, code.trim()); onUnlocked(); })}>
            {t('signin.unlock.confirm')}
          </button>
        </>
      )}
      {error && <p role="alert" className="text-[var(--maze-danger)]">{error}</p>}
    </div>
  );
};
