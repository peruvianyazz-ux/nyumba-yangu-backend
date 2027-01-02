import React, { useState } from 'react';
import { OwnerUnlock } from './OwnerUnlock.tsx';
import { PasswordInput } from '../ui/PasswordInput.tsx';
import { api, ApiHttpError } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';
import { setStaffToken } from '../../lib/staffSession.ts';
import { companyLoginMessageKey, formatCompanyIdInput, shouldLockToCounter, validateCompanyLogin } from './roleSignInModel.ts';

export interface RoleSignInResult {
  staffId: string;
  name: string;
  role: string;
  roles: string[];
  unlockedOwner: boolean;
}

interface RoleSignInFormProps {
  busy: boolean;
  error: string;
  companyId: string;
  password: string;
  onCompanyIdChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/** Presentational form: company ID and password only. No PIN, no name list. */
export const RoleSignInForm: React.FC<RoleSignInFormProps> = ({
  busy, error, companyId, password, onCompanyIdChange, onPasswordChange, onSubmit,
}) => (
  <form onSubmit={onSubmit} className="space-y-4" autoComplete="off">
    <h2 className="text-lg font-semibold text-[var(--maze-text)]">{t('signin.title')}</h2>
    <p className="text-sm text-[var(--maze-text-muted)]">{t('signin.description')}</p>
    <label className="block text-sm">
      <span className="block mb-1 font-medium">{t('signin.company_id')}</span>
      <input
        type="text"
        value={companyId}
        disabled={busy}
        maxLength={7}
        placeholder="XXX-XXX"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onCompanyIdChange(formatCompanyIdInput(e.target.value))}
        className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 tracking-[0.2em]"
      />
    </label>
    <label className="block text-sm">
      <span className="block mb-1 font-medium">{t('signin.password')}</span>
      <PasswordInput
        value={password}
        disabled={busy}
        autoComplete="off"
        onChange={(e) => onPasswordChange(e.target.value)}
        className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3"
      />
    </label>
    {error && (
      <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p>
    )}
    <button
      type="submit"
      disabled={busy}
      className="w-full min-h-[44px] rounded-full bg-[var(--maze-accent)] text-[var(--maze-accent-ink,#fff)] font-semibold disabled:opacity-60"
    >
      {busy ? t('signin.submitting') : t('signin.submit')}
    </button>
  </form>
);

/**
 * Counter lock for this tab. BusinessApp restores the lock from this record on mount, so a
 * cashier, accountant or auditor lands in their locked view. Other roles clear any old lock.
 */
export function storeCounterLock(uid: string, staff: { id: string; name: string; role: string } | null, role: string): void {
  try {
    const key = `maze_cashier_${uid}`;
    if (staff && shouldLockToCounter(role)) {
      sessionStorage.setItem(key, JSON.stringify({ ...staff, role }));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // storage blocked: the sign-in still works, the lock simply is not restored after a reload
  }
}

interface RoleSignInPanelProps {
  /** Owner uid, used to store the staff token and counter lock for this tab only. */
  uid: string;
  /** Token of the sign-in-only session created on this device. */
  token: string | null;
  onSignedIn: (result: RoleSignInResult) => void;
}

/** Container: submits company-login. Mount only for signin_only sessions. */
export const RoleSignInPanel: React.FC<RoleSignInPanelProps> = ({ uid, token, onSignedIn }) => {
  const [companyId, setCompanyId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pausedId, setPausedId] = useState('');
  const [setupMode, setSetupMode] = useState(false);
  const [setupCode, setSetupCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPausedId('');
    const checked = validateCompanyLogin({ companyId, password });
    if (!checked.ok) {
      setError(t(checked.messageKey));
      return;
    }
    setBusy(true);
    try {
      const res = await api.companyLogin(token, checked.body);
      setStaffToken(uid, res.staff_token, res.role);
      storeCounterLock(uid, res.staff, res.role);
      setPassword('');
      onSignedIn({
        staffId: res.staff?.id ?? '',
        name: res.staff?.name ?? '',
        role: res.role,
        roles: res.roles || [],
        unlockedOwner: res.unlocked_owner,
      });
    } catch (err) {
      setPassword('');
      const status = err instanceof ApiHttpError ? err.status : 0;
      if (status === 423 || status === 429) setPausedId(checked.body.company_id);
      setError(status === 0 ? t('signin.error.other') : t(companyLoginMessageKey(status)));
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 12 || newPassword.length > 128 || /\s/.test(newPassword) ||
        !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword) ||
        (companyId.replace(/[^A-Z0-9]/gi, '').length > 0 &&
          newPassword.toUpperCase().replace(/[^A-Z0-9]/g, '').includes(companyId.replace(/[^A-Z0-9]/gi, '').toUpperCase()))) {
      setError('Use 12–128 characters with at least one letter and one number. Do not include your Company ID or spaces.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    if (!companyId || !setupCode.trim()) {
      setError('Enter your Company ID and one-time setup code.');
      return;
    }
    setBusy(true);
    try {
      await api.completeStaffCredentialSetup(token, {
        company_id: companyId,
        setup_code: setupCode.trim(),
        password: newPassword,
      });
      const res = await api.companyLogin(token, { company_id: companyId, password: newPassword });
      setStaffToken(uid, res.staff_token, res.role);
      storeCounterLock(uid, res.staff, res.role);
      setSetupCode('');
      setNewPassword('');
      setConfirmPassword('');
      onSignedIn({
        staffId: res.staff?.id ?? '',
        name: res.staff?.name ?? '',
        role: res.role,
        roles: res.roles || [],
        unlockedOwner: res.unlocked_owner,
      });
    } catch (err) {
      const status = err instanceof ApiHttpError ? err.status : 0;
      setError(err instanceof Error ? err.message : status === 0 ? t('signin.error.other') : 'Password setup failed. Check your details and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {!setupMode ? (
        <>
          <RoleSignInForm
            busy={busy}
            error={error}
            companyId={companyId}
            password={password}
            onCompanyIdChange={setCompanyId}
            onPasswordChange={setPassword}
            onSubmit={handleSubmit}
          />
          {pausedId && <OwnerUnlock token={token} companyId={pausedId} onUnlocked={() => { setPausedId(''); setError(t('signin.unlock.done')); }} />}
          <button type="button" onClick={() => { setError(''); setSetupMode(true); }} className="w-full min-h-[40px] text-sm underline">
            First time here? Set up your password
          </button>
        </>
      ) : (
        <form onSubmit={handleCompleteSetup} className="space-y-3" autoComplete="off">
          <h2 className="text-lg font-semibold text-[var(--maze-text)]">Set up your staff password</h2>
          <p className="text-sm text-[var(--maze-text-muted)]">Use the Company ID and one-time code provided by your business administrator. Choose a password you can remember.</p>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">Company ID</span>
            <input value={companyId} maxLength={7} placeholder="XXX-XXX" autoCapitalize="characters" onChange={(e) => setCompanyId(formatCompanyIdInput(e.target.value))} className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 tracking-[0.2em]" />
          </label>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">One-time setup code</span>
            <input value={setupCode} onChange={(e) => setSetupCode(e.target.value)} autoComplete="off" spellCheck={false} className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 font-mono tracking-wider" />
          </label>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">Choose password</span>
            <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3" />
          </label>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">Confirm password</span>
            <PasswordInput value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3" />
          </label>
          <p className="text-xs text-[var(--maze-text-muted)]">At least 12 characters, with both letters and numbers. Punctuation is allowed. Your administrator cannot see this password.</p>
          {error && <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p>}
          <button type="submit" disabled={busy} className="w-full min-h-[44px] rounded-full bg-[var(--maze-accent)] text-[var(--maze-accent-ink,#fff)] font-semibold disabled:opacity-60">
            {busy ? 'Setting up…' : 'Set password and sign in'}
          </button>
          <button type="button" onClick={() => { setSetupMode(false); setError(''); }} className="w-full min-h-[40px] text-sm underline">Back to sign in</button>
        </form>
      )}
    </div>
  );
};
