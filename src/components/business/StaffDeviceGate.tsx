import React, { useEffect, useState } from 'react';
import type { SessionInfo } from '../../shared/types.ts';
import { api } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';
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
  useEffect(() => {
    let cancelled = false;
    api.ownerSetupStatus(session.token)
      .then((res) => { if (!cancelled) setSetupOpen(res.needs_setup); })
      .catch(() => { if (!cancelled) setSetupOpen(false); });
    return () => { cancelled = true; };
  }, [session.token]);
  return (
  <main className="min-h-screen flex items-center justify-center bg-[var(--maze-canvas)] p-4">
    <div className="w-full max-w-sm space-y-6 rounded-[20px] bg-[var(--maze-surface)] p-6 border border-[var(--maze-border)]">
      {setupOpen === null ? null : setupOpen ? (
        <>
          <OwnerCompanySetup token={session.token} onComplete={(id) => setIssuedId(id)} />
          {issuedId ? (
            <button
              type="button"
              onClick={() => setSetupOpen(false)}
              className="w-full min-h-[44px] rounded-full bg-[var(--maze-accent)] text-[var(--maze-accent-ink,#fff)] font-semibold"
            >
              Continue to sign in
            </button>
          ) : null}
        </>
      ) : (
        <RoleSignInPanel uid={session.uid} token={session.token} onSignedIn={() => onSignedIn()} />
      )}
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
