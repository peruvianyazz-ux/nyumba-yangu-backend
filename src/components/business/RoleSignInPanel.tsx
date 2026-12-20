import React, { useEffect, useState } from 'react';
import { api, ApiHttpError } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';
import { setStaffToken } from '../../lib/staffSession.ts';
import {
  rolesForStaff,
  validateRoleSignIn,
  verifyPinMessageKey,
  type SignInStaffOption,
} from './roleSignInModel.ts';

export interface RoleSignInResult {
  staffId: string;
  role: string;
  roles: string[];
  unlockedOwner: boolean;
}

interface RoleSignInFormProps {
  staff: SignInStaffOption[];
  busy: boolean;
  error: string;
  staffId: string;
  pin: string;
  role: string;
  onStaffChange: (id: string) => void;
  onPinChange: (pin: string) => void;
  onRoleChange: (role: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/** Presentational form. Kept free of effects so it renders the same way in tests. */
export const RoleSignInForm: React.FC<RoleSignInFormProps> = ({
  staff, busy, error, staffId, pin, role,
  onStaffChange, onPinChange, onRoleChange, onSubmit,
}) => {
  const held = rolesForStaff(staff, staffId);
  return (
    <form onSubmit={onSubmit} className="space-y-4" autoComplete="off">
      <h2 className="text-lg font-semibold text-[var(--maze-text)]">{t('signin.title')}</h2>
      <p className="text-sm text-[var(--maze-text-muted)]">{t('signin.description')}</p>
      {staff.length === 0 ? (
        <p className="text-sm text-[var(--maze-text-muted)]">{t('signin.empty')}</p>
      ) : (
        <>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">{t('signin.staff')}</span>
            <select
              value={staffId}
              disabled={busy}
              onChange={(e) => onStaffChange(e.target.value)}
              className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3"
            >
              <option value="">{t('signin.staff_placeholder')}</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="block mb-1 font-medium">{t('signin.pin')}</span>
            <input
              type="password"
              inputMode="numeric"
              pattern="\d{4}"
              maxLength={4}
              autoComplete="off"
              value={pin}
              disabled={busy}
              onChange={(e) => onPinChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 tracking-[0.4em]"
            />
          </label>
          {held.length > 1 && (
            <label className="block text-sm">
              <span className="block mb-1 font-medium">{t('signin.role')}</span>
              <select
                value={role}
                disabled={busy}
                onChange={(e) => onRoleChange(e.target.value)}
                className="w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3"
              >
                <option value="">{t('signin.role')}</option>
                {held.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
          )}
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
        </>
      )}
    </form>
  );
};

interface RoleSignInPanelProps {
  /** Owner uid, used to store the staff token the same way BusinessApp does. */
  uid: string;
  token: string | null;
  onSignedIn: (result: RoleSignInResult) => void;
}

/** Container: loads names from signin-options and submits verify-pin. Mount only for signin_only sessions. */
export const RoleSignInPanel: React.FC<RoleSignInPanelProps> = ({ uid, token, onSignedIn }) => {
  const [staff, setStaff] = useState<SignInStaffOption[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [staffId, setStaffId] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.staffSignInOptions(token)
      .then((res) => { if (!cancelled) setStaff(res.staff || []); })
      .catch(() => { if (!cancelled) setLoadError(t('signin.error.load')); });
    return () => { cancelled = true; };
  }, [token]);

  if (loadError) return <p role="alert" className="text-sm text-[var(--maze-danger)]">{loadError}</p>;
  if (staff === null) return <p aria-live="polite" className="text-sm text-[var(--maze-text-muted)]">{t('signin.loading')}</p>;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const checked = validateRoleSignIn({ staffId, pin, role, heldRoles: rolesForStaff(staff, staffId) });
    if (!checked.ok) {
      setError(t(checked.messageKey));
      return;
    }
    setBusy(true);
    try {
      const res = await api.verifyStaffPin(token, checked.body);
      if (res.staff_token) setStaffToken(uid, res.staff_token);
      setPin('');
      onSignedIn({
        staffId: checked.body.staff_id,
        role: res.role || checked.body.requested_role || '',
        roles: res.roles || [],
        unlockedOwner: res.unlocked_owner,
      });
    } catch (err) {
      setPin('');
      const status = err instanceof ApiHttpError ? err.status : 0;
      setError(status === 0 ? t('signin.error.other') : t(verifyPinMessageKey(status)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RoleSignInForm
      staff={staff}
      busy={busy}
      error={error}
      staffId={staffId}
      pin={pin}
      role={role}
      onStaffChange={(id) => { setStaffId(id); setRole(''); }}
      onPinChange={setPin}
      onRoleChange={setRole}
      onSubmit={handleSubmit}
    />
  );
};
