import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, LogOut } from 'lucide-react';
import { unwrapDekWithPassword, unwrapDekWithRecovery } from '../lib/crypto.ts';
import type { VaultEnvelope } from '../shared/types.ts';

interface VaultUnlockModalProps {
  open: boolean;
  username: string;
  envelope: VaultEnvelope;
  onUnlocked: (vaultDek: Uint8Array) => void;
  onSignOut: () => void;
}

export const VaultUnlockModal: React.FC<VaultUnlockModalProps> = ({
  open,
  username,
  envelope,
  onUnlocked,
  onSignOut,
}) => {
  const [useRecovery, setUseRecovery] = useState(false);
  const [password, setPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (!useRecovery) {
        if (!password) {
          setError('Enter your account password to unlock your vault key in memory');
          setBusy(false);
          return;
        }
        const dek = await unwrapDekWithPassword(
          envelope.wrapped_dek_pw,
          password,
          envelope.vault_salt
        );
        setPassword('');
        onUnlocked(dek);
      } else {
        if (!recoveryKey.trim()) {
          setError('Enter your 26-character Recovery Key');
          setBusy(false);
          return;
        }
        if (!envelope.wrapped_dek_recovery) {
          setError('Use Forgot Password to unwrap via OTP-verified Recovery Key, or enter your password.');
          setBusy(false);
          return;
        }
        const dek = unwrapDekWithRecovery(
          envelope.wrapped_dek_recovery,
          recoveryKey.trim(),
          envelope.vault_salt
        );
        setRecoveryKey('');
        onUnlocked(dek);
      }
    } catch {
      setError(
        useRecovery
          ? 'Could not decrypt vault with that Recovery Key. Check every group and try again.'
          : 'Incorrect password for your encrypted vault.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-unlock-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-900">
        <div className="px-6 py-5 border-b border-slate-200 bg-slate-50 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-100 text-[#1F5FCF] flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 id="vault-unlock-title" className="text-base font-bold text-slate-900">
              Unlock Encrypted Vault
            </h2>
            <p className="text-xs text-slate-600 truncate">
              @{username} · Zero-Knowledge Vault Key stays strictly in RAM
            </p>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="p-6 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Your session cookie restored authentication, and your decryption key is never stored
            in browser storage. Enter your password once to unlock encrypted sync.
          </p>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#D92B2B] font-medium">
              {error}
            </div>
          )}

          {!useRecovery ? (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Account Password
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password to unlock vault"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 pr-10 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Toggle password visibility"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Recovery Key
              </label>
              <input
                type="text"
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 font-mono text-xs tracking-wider text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-xl bg-[#1F5FCF] text-white text-sm font-semibold hover:bg-[#194EB0] disabled:opacity-50 transition-colors"
          >
            {busy ? 'Deriving 600k PBKDF2 Key...' : 'Unlock Encrypted Sync'}
          </button>

          <div className="flex items-center justify-between pt-1">
            {envelope.wrapped_dek_recovery ? (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setUseRecovery((v) => !v);
                }}
                className="text-xs font-semibold text-[#1F5FCF] hover:underline inline-flex items-center gap-1"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {useRecovery ? 'Use Password Instead' : 'Use Recovery Key'}
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">Forgot password? Sign out to reset.</span>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="text-xs font-semibold text-slate-500 hover:text-[#D92B2B] inline-flex items-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
