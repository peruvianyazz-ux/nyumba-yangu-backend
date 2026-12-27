import { useEffect, useState } from 'react';
import { PasswordInput } from '../ui/PasswordInput.tsx';
import { api, ApiHttpError } from '../../lib/api';
import { VerificationCodeInput } from '../ui/VerificationCodeInput.tsx';

/**
 * Owner company sign-in: first-time setup, or recovery (`recover`) of a lost ID or password.
 * The owner proves who they are with an emailed code, chooses a password and is shown the company ID.
 */
export function OwnerCompanySetup({ token, recover = false, onComplete }: { token: string; recover?: boolean; onComplete?: (companyId: string, password: string) => void }) {
  const [loading, setLoading] = useState(!recover);
  const [needsSetup, setNeedsSetup] = useState(recover);
  const [proof, setProof] = useState<{ method: 'email' | 'password'; email?: string } | null>(null);
  const [proofValue, setProofValue] = useState('');
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Non-owners get 403 from the server; they never see this panel.
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (recover) return;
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
  }, [token, recover]);

  async function requestProof() {
    setError(null);
    setBusy(true);
    try {
      setProof(await api.requestOwnerCode(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the code. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const res = await api.setOwnerCompanyPassword(
        token,
        password,
        proof?.method === 'email' ? { code: proofValue } : { account_password: proofValue }
      );
      const saved = password;
      setCompanyId(res.company_id);
      setNeedsSetup(false);
      setPassword('');
      setConfirm('');
      setProofValue('');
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
      <h2 id="owner-company-setup" className="text-base font-semibold">
        {recover ? 'Reset the owner company sign-in' : 'Owner: set up your company sign-in'}
      </h2>
      <p className="mt-1 text-sm text-[var(--maze-text-muted)]">
        {!proof
          ? 'Only the business owner can do this. We first check that it is you.'
          : proof.method === 'email'
            ? `Enter the code sent to ${proof.email}, then choose a company password of at least 12 characters with letters and numbers.`
            : 'Enter your account password, then choose a different company password of at least 12 characters with letters and numbers.'}
      </p>
      {!proof ? (
        <div className="mt-3 grid gap-3">
          {error ? <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p> : null}
          <button type="button" disabled={busy} onClick={() => void requestProof()}
            className="min-h-[44px] rounded-xl bg-[var(--maze-accent)] px-4 py-2 text-sm font-semibold text-[var(--maze-surface)] disabled:opacity-60">
            {busy ? 'Checking…' : 'Verify that I am the owner'}
          </button>
        </div>
      ) : (
      <form className="mt-3 grid gap-3" onSubmit={submit}>
        <label className="grid gap-1 text-sm">
          <span>{proof.method === 'email' ? 'Emailed code' : 'Account password'}</span>
          {proof.method === 'email' ? (
            <VerificationCodeInput value={proofValue} onChange={setProofValue} label="6-digit owner verification code" />
          ) : (
            <PasswordInput autoComplete="current-password" value={proofValue} onChange={(e) => setProofValue(e.target.value)}
              className="w-full rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2" required />
          )}
        </label>
        <label className="grid gap-1 text-sm">
          <span>Company password</span>
          <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2" required />
        </label>
        <label className="grid gap-1 text-sm">
          <span>Confirm password</span>
          <PasswordInput autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            className="rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2" required />
        </label>
        {error ? <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p> : null}
        <div>
          <button type="submit" disabled={busy} className="rounded-xl bg-[var(--maze-accent)] px-4 py-2 text-sm font-semibold text-[var(--maze-surface)] disabled:opacity-60">
            {busy ? 'Saving…' : 'Save company password'}
          </button>
        </div>
      </form>
      )}
    </section>
  );
}
