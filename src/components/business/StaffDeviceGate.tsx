import React, { useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '../../shared/types.ts';
import { normalizeBusinessVerticalId, verticalBackgroundImage } from '../../shared/businessVerticals.ts';
import { api, ApiHttpError } from '../../lib/api.ts';
import { setStaffToken } from '../../lib/staffSession.ts';
import { storeCounterLock } from './RoleSignInPanel.tsx';
import { t } from '../../lib/i18n.ts';
import { CompanyBrandBanner, useCompanyBranding } from './CompanyBrand.tsx';
import { brandCssVars } from '../../shared/orgRegistry/branding.ts';
import { OwnerCompanySetup } from './OwnerCompanySetup.tsx';
import { RoleSignInPanel } from './RoleSignInPanel.tsx';

interface StaffDeviceGateProps {
  session: SessionInfo;
  /** Called after company sign-in succeeds; the parent reloads the session, which is now a full session. */
  onSignedIn: () => void;
  onSignOut: () => void;
}

/**
 * Shown instead of the business dashboard while the device session is sign-in only.
 * Renders nothing but the staff sign-in form and a sign-out control, so no data screen loads.
 */
export const StaffDeviceGate: React.FC<StaffDeviceGateProps> = ({ session, onSignedIn, onSignOut }) => {
  // null = still checking. The owner sets the company password first, then signs in with it.
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  // Set once the owner has saved the password; the ID stays on screen until they continue.
  const [issuedId, setIssuedId] = useState<string | null>(null);
  // The password just set is kept only in memory until the owner continues; it is never stored or shown.
  const justSet = useRef<{ companyId: string; password: string } | null>(null);
  const [continueError, setContinueError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [statusRetry, setStatusRetry] = useState(0);
  // Lost ID or password: the owner sets a new one from this screen.
  const [recovering, setRecovering] = useState(false);
  const { branding } = useCompanyBranding(session.token);
  const background = verticalBackgroundImage(normalizeBusinessVerticalId(session.vendor_profile?.business_type));

  // Owner proceeds straight into the owner interface with the password they just set.
  const continueAfterSetup = async () => {
    const pending = justSet.current;
    justSet.current = null;
    if (!pending) { setSetupOpen(false); return; }
    setContinueError('');
    try {
      const res = await api.companyLogin(session.token, { company_id: pending.companyId, password: pending.password });
      setStaffToken(session.uid, res.staff_token, res.role);
      storeCounterLock(session.uid, res.staff, res.role);
      onSignedIn();
    } catch {
      setContinueError('Sign in with your company ID and password to continue.');
      setSetupOpen(false);
    }
  };
  useEffect(() => {
    let cancelled = false;
    api.ownerSetupStatus(session.token)
      .then((res) => { if (!cancelled) setSetupOpen(res.needs_setup); })
      .catch((err) => {
        if (cancelled) return;
        // Only a deliberate 403 (non-owner or already-completed owner setup) should
        // fall through to ordinary staff sign-in. Network/5xx failures must never
        // send a first-time owner to a company-ID form they cannot complete.
        if (err instanceof ApiHttpError && err.status === 403) setSetupOpen(false);
        else setStatusError('We could not check your company setup. Please retry; your company ID has not been issued yet.');
      });
    return () => { cancelled = true; };
  }, [session.token, statusRetry]);
  return (
  <main
    className="min-h-screen flex items-center justify-center bg-[var(--maze-canvas)] p-4"
    style={{
      ...brandCssVars(branding?.colors ?? []),
      ...(background ? { backgroundImage: `url(${background})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
    } as React.CSSProperties}
  >
    <div className="w-full max-w-sm space-y-6 rounded-[20px] bg-[var(--maze-surface)] p-6 border border-[var(--maze-border)]">
      <CompanyBrandBanner branding={branding} />
      {statusError ? (
        <section role="alert" className="space-y-3">
          <p className="text-sm text-[var(--maze-danger)]">{statusError}</p>
          <button type="button" onClick={() => { setStatusError(''); setSetupOpen(null); setStatusRetry((value) => value + 1); }} className="w-full min-h-[44px] rounded-full bg-[var(--maze-accent)] text-[var(--maze-accent-ink,#fff)] font-semibold">Retry company setup check</button>
        </section>
      ) : setupOpen === null ? null : setupOpen || recovering ? (
        <>
          <OwnerCompanySetup
            key={recovering ? 'recover' : 'setup'}
            recover={recovering}
            token={session.token}
            onComplete={(id, pw) => {
              justSet.current = { companyId: id, password: pw };
              setIssuedId(id);
            }}
          />
          {issuedId ? (
            <button
              type="button"
              onClick={() => void continueAfterSetup()}
              className="w-full min-h-[44px] rounded-full bg-[var(--maze-accent)] text-[var(--maze-accent-ink,#fff)] font-semibold"
            >
              Continue to the owner dashboard
            </button>
          ) : null}
          {continueError ? <p role="alert" className="text-sm text-[var(--maze-danger)]">{continueError}</p> : null}
        </>
      ) : (
        <>
          <RoleSignInPanel uid={session.uid} token={session.token} onSignedIn={() => onSignedIn()} />
          <button type="button" onClick={() => setRecovering(true)} className="w-full min-h-[44px] text-sm underline">
            {t('signin.owner_recover')}
          </button>
        </>
      )}
      {recovering && !issuedId ? (
        <button type="button" onClick={() => setRecovering(false)} className="w-full min-h-[44px] text-sm underline">
          {t('signin.back')}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onSignOut}
        className="w-full min-h-[44px] rounded-full border border-[var(--maze-border)] text-sm"
      >
        {t('signin.sign_out')}
      </button>
    </div>
  </main>
  );
};
