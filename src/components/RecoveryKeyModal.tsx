import React, { useState } from 'react';
import { Check, Copy, Download, KeyRound, ShieldAlert } from 'lucide-react';

interface RecoveryKeyModalProps {
  open: boolean;
  username: string;
  recoveryKey: string;
  title?: string;
  subtitle?: string;
  onConfirmSaved: () => void;
}

export const RecoveryKeyModal: React.FC<RecoveryKeyModalProps> = ({
  open,
  username,
  recoveryKey,
  title = 'Save Your Recovery Key',
  subtitle = 'Your encrypted vault key stays strictly on your device. Save this 128-bit Recovery Key once—if you ever forget your password, this is the only way to unlock your encrypted records and files.',
  onConfirmSaved,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked in some restricted WebViews; fallback below
      const el = document.createElement('textarea');
      el.value = recoveryKey;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleDownloadTxt = () => {
    const cleanUser = (username || 'account').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const content = [
      'MAZE® ZERO-KNOWLEDGE ENCRYPTED VAULT — RECOVERY KEY',
      '====================================================',
      `Account: ${username || 'Maze User'}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Recovery Key:',
      recoveryKey,
      '',
      'IMPORTANT:',
      '- Keep this key offline in a safe place (password manager or printed copy).',
      '- Maze servers never receive your Recovery Key or master encryption key.',
      '- Without your password OR this Recovery Key, encrypted vault data cannot be decrypted.',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maze-recovery-key-${cleanUser}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 dark:bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recovery-key-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#2C2C2E] shadow-2xl overflow-hidden text-slate-900 dark:text-white">
        <div className="px-6 py-5 border-b border-slate-200 dark:border-[#2C2C2E] bg-slate-50 dark:bg-[#141414] flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-[#451A03] text-amber-700 dark:text-[#FCD34D] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 id="recovery-key-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
              {title}
            </h2>
            <p className="text-xs text-slate-600 dark:text-[#B4B4BA] mt-1 leading-relaxed">{subtitle}</p>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <div className="rounded-xl border border-slate-300 dark:border-[#2C2C2E] bg-slate-900 dark:bg-[#141414] text-lime-300 px-4 py-4 text-center">
            <p className="text-[11px] uppercase tracking-wider text-slate-400 dark:text-[#B4B4BA] font-semibold mb-1.5">
              Zero-Knowledge Recovery Key (Shown Once)
            </p>
            <p className="font-mono text-base sm:text-lg font-bold tracking-wider select-all break-all">
              {recoveryKey}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-[#2C2C2E] bg-white dark:bg-[#141414] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-50 dark:hover:bg-[#1C1C1E] transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#86EFAC]" />
                  Copied to Clipboard
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-slate-600 dark:text-[#B4B4BA]" />
                  Copy Recovery Key
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadTxt}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-[#2C2C2E] bg-white dark:bg-[#141414] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-50 dark:hover:bg-[#1C1C1E] transition-colors"
            >
              {downloaded ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#86EFAC]" />
                  Downloaded .txt Backup
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-slate-600 dark:text-[#B4B4BA]" />
                  Download Backup (.txt)
                </>
              )}
            </button>
          </div>

          <div className="rounded-xl border border-amber-200 dark:border-[#2C2C2E] bg-amber-50 dark:bg-[#451A03] px-3.5 py-2.5 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-[#FCD34D] shrink-0 mt-0.5" />
            <p className="text-xs text-amber-900 dark:text-[#FCD34D] leading-relaxed">
              This key is never transmitted to or stored on Maze servers. Keep a copy offline before
              continuing.
            </p>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-[#B4B4BA] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 dark:border-[#2C2C2E] text-[#1F5FCF] focus:ring-[#1F5FCF]"
            />
            <span>
              I have copied or downloaded my Recovery Key and stored it safely offline.
            </span>
          </label>

          <button
            type="button"
            disabled={!confirmed}
            onClick={onConfirmSaved}
            className="w-full min-h-[44px] rounded-xl bg-[#1F5FCF] dark:bg-white text-white dark:text-black text-sm font-semibold hover:bg-[#194EB0] dark:hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
          >
            Continue to Encrypted Vault
          </button>
        </div>
      </div>
    </div>
  );
};
