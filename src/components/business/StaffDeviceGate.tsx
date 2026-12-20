import React from 'react';
import type { SessionInfo } from '../../shared/types.ts';
import { t } from '../../lib/i18n.ts';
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
export const StaffDeviceGate: React.FC<StaffDeviceGateProps> = ({ session, onSignedIn, onSignOut }) => (
  <main className="min-h-screen flex items-center justify-center bg-[var(--maze-canvas)] p-4">
    <div className="w-full max-w-sm space-y-6 rounded-[20px] bg-[var(--maze-surface)] p-6 border border-[var(--maze-border)]">
      <RoleSignInPanel uid={session.uid} token={session.token} onSignedIn={() => onSignedIn()} />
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
