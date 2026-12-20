import { useEffect, useState } from 'react';
import { api, ApiHttpError } from '../../lib/api';

/**
 * Owner first-time setup. The owner chooses the company password once; the company ID is issued and shown.
 * Only the owner sees this panel. After setup it shows the company ID only (changes come in a later step).
 */
export function OwnerCompanySetup({ token, onComplete }: { token: string; onComplete?: (companyId: string, password: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Non-owners get 403 from the server; they never see this panel.
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.ownerSetupStatus(token)
      .then((res) => {
        if (cancelled) return;
        setNeedsSetup(res.needs_setup);
        setCompanyId(res.company_id);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiHttpError && err.status === 403) setHidden(true);
        else setError('Could not load the company sign-in. Try again.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const res = await api.setOwnerCompanyPassword(token, password);
      const saved = password;
      setCompanyId(res.company_id);
      setNeedsSetup(false);
      setPassword('');
      setConfirm('');
      onComplete?.(res.company_id, saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the company password.');
    } finally {
      setBusy(false);
    }
  }

  if (loading || hidden) return null;

  if (!needsSetup && companyId) {
    return (
      <section aria-labelledby="owner-company-id" className="rounded-2xl border border-[var(--maze-border)] p-4">
        <h2 id="owner-company-id" className="text-base font-semibold">Your company ID</h2>
        <p className="mt-1 text-sm text-[var(--maze-text-muted)]">
          Use this ID with your company password to sign in to the company dashboard.
        </p>
        <p className="mt-2 font-mono text-lg tracking-wider" data-testid="owner-company-id">{companyId}</p>
      </section>
    );
  }

  if (!needsSetup) return null;

  return (
    <section aria-labelledby="owner-company-setup" className="rounded-2xl border border-[var(--maze-border)] p-4">
      <h2 id="owner-company-setup" className="text-base font-semibold">Set up your company password</h2>
      <p className="mt-1 text-sm text-[var(--maze-text-muted)]">
        Choose a password of at least 12 characters with letters and numbers. Your company ID is issued when you save.
      </p>
      <form className="mt-3 grid gap-3" onSubmit={submit}>
        <label className="grid gap-1 text-sm">
          <span>Company password</span>
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2" required />
        </label>
        <label className="grid gap-1 text-sm">
          <span>Confirm password</span>
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            className="rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2" required />
        </label>
        {error ? <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p> : null}
        <div>
          <button type="submit" disabled={busy} className="rounded-xl bg-[var(--maze-accent)] px-4 py-2 text-sm font-semibold text-[var(--maze-surface)] disabled:opacity-60">
            {busy ? 'Saving…' : 'Save company password'}
          </button>
        </div>
      </form>
    </section>
  );
}
