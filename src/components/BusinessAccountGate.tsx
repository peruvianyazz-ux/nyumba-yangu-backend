import React, { useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import type { SessionInfo } from '../shared/types.ts';

interface BusinessAccountGateProps {
  session: SessionInfo;
  onSignOut: () => Promise<void>;
}

export const BusinessAccountGate: React.FC<BusinessAccountGateProps> = ({ session, onSignOut }) => {
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <main className="min-h-screen warm-bento-canvas text-[#0F172A] px-4 py-8 flex items-center justify-center">
      <section className="w-full max-w-xl bento-glass p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3 border-b border-slate-200/80 pb-4">
          <img
            src="/business-icon.png"
            alt="Maze® Business"
            className="w-11 h-11 rounded-2xl border border-slate-200 object-cover bg-white shrink-0"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">Business sign-in required</h1>
            <p className="text-xs text-slate-600">Currently signed in as <strong>@{session.username}</strong>.</p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white/75 p-4 flex gap-3">
          <ShieldCheck className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900">Household and Business accounts sign in separately.</p>
            <p className="text-sm text-slate-600">
              This household session cannot be upgraded into a Business session. Sign out, then sign in or register with the Business account. Business access requires the company ID and password step.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={signingOut}
          onClick={() => void handleSignOut()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-sm font-bold min-h-[46px] disabled:opacity-60"
        >
          <LogOut className="w-4 h-4" />
          {signingOut ? 'Signing out…' : 'Sign out and continue to Business sign-in'}
        </button>
      </section>
    </main>
  );
};
