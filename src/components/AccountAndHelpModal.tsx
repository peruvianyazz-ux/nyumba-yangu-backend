import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  FileText,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Paperclip,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  compressImageToWebpMax2Mb,
  decryptBinaryFile,
  deleteCachedDecryptedFile,
  encryptBinaryFile,
  generateFileId,
  getCachedDecryptedFile,
  putCachedDecryptedFile,
} from '../lib/crypto.ts';
import { downloadTextPdf } from '../lib/pdfGenerator.ts';
import { RecoveryKeyModal } from './RecoveryKeyModal.tsx';
import {
  APP_VERSION,
  COMPANY_ADDRESS,
  COMPANY_NAME,
  COPYRIGHT_NOTICE,
  isBuiltinReleasePortalUrl,
  resolveLiveDownloadUrl,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from '../shared/syncCore.ts';
import {
  isTestAccountUid,
  type TestAccountsStatusResponse,
} from '../shared/testAccounts.ts';
import type {
  ActiveSessionInfo,
  AdminAccountSummary,
  EncryptedFileMeta,
  Policies,
  SessionInfo,
  SyncConflict,
} from '../shared/types.ts';

interface AccountAndHelpModalProps {
  open: boolean;
  initialTab?: 'account' | 'help' | 'admin';
  onClose: () => void;
  session: SessionInfo;
  lastSynced: string | null;
  pendingCount: number;
  syncing: boolean;
  conflicts: SyncConflict[];
  policies: Policies;
  onSyncNow: () => Promise<void>;
  onResolveConflict: (conflict: SyncConflict, keep: 'mine' | 'theirs') => void;
  onRenameUsername: (newName: string) => Promise<void>;
  onToggleMessageVisibility: (visible: boolean) => Promise<void>;
  onChangePassword: (currentPass: string, newPass: string) => Promise<void>;
  onDeleteAccount: (
    auth: string | { password?: string; confirm?: string; firebase_id_token?: string }
  ) => Promise<void>;
  onSignOut: () => Promise<void>;
  onSavePolicies: (next: Partial<Policies>) => Promise<void>;
  onOpenDownloads?: () => void;
  onDataMutated?: () => void;
  vaultDek?: Uint8Array | null;
  vaultVersion?: number;
  onRequestUnlockVault?: () => void;
  onEnableEncryption?: (passphrase: string) => Promise<string>;
  onDisableEncryption?: (auth: { password?: string; confirm?: string }) => Promise<void>;
}

export const AccountAndHelpModal: React.FC<AccountAndHelpModalProps> = ({
  open,
  initialTab = 'account',
  onClose,
  session,
  lastSynced,
  pendingCount,
  syncing,
  conflicts,
  policies,
  onSyncNow,
  onResolveConflict,
  onRenameUsername,
  onToggleMessageVisibility,
  onChangePassword,
  onDeleteAccount,
  onSignOut,
  onSavePolicies,
  onOpenDownloads,
  onDataMutated,
  vaultDek = null,
  vaultVersion = 1,
  onRequestUnlockVault,
  onEnableEncryption,
  onDisableEncryption,
}) => {
  const [tab, setTab] = useState<'account' | 'help' | 'admin'>(initialTab);
  const [newUsername, setNewUsername] = useState(session.username);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [deletePass, setDeletePass] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [activeSessions, setActiveSessions] = useState<ActiveSessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Admin state (strict username + email directory ONLY)
  const [accounts, setAccounts] = useState<AdminAccountSummary[]>([]);
  const [accountsQuery, setAccountsQuery] = useState('');
  const [accountsTotal, setAccountsTotal] = useState<number | null>(null);
  const [accountsHasMore, setAccountsHasMore] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [loadingMoreAccounts, setLoadingMoreAccounts] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<Policies>(policies);
  const [testAccountsStatus, setTestAccountsStatus] = useState<TestAccountsStatusResponse | null>(null);
  const [testAccountsBusy, setTestAccountsBusy] = useState(false);
  const [showTestAccountsList, setShowTestAccountsList] = useState(false);
  const [legacyUrl, setLegacyUrl] = useState('');
  const [legacyToken, setLegacyToken] = useState('');
  const [legacyBusy, setLegacyBusy] = useState(false);

  const [encryptedFiles, setEncryptedFiles] = useState<EncryptedFileMeta[]>([]);
  const [fileBusy, setFileBusy] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<{
    fileId: string;
    url: string;
    mimeType: string;
    fromCache: boolean;
  } | null>(null);

  const [showEnableE2eeForm, setShowEnableE2eeForm] = useState(false);
  const [e2eePassphrase, setE2eePassphrase] = useState('');
  const [showDisableE2eeForm, setShowDisableE2eeForm] = useState(false);
  const [disableAuthInput, setDisableAuthInput] = useState('');
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState('');

  const hasLocalPassword = session.has_local_password !== false;
  const hasVault = Boolean(session.vault_envelope);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setNewUsername(session.username);
      setPolicyDraft(policies);
      setFeedback(null);
      setShowDeleteConfirm(false);
      setDeletePass('');
      setShowEnableE2eeForm(false);
      setE2eePassphrase('');
      setShowDisableE2eeForm(false);
      setDisableAuthInput('');
    }
  }, [open, initialTab, session.username, policies]);

  useEffect(() => {
    if (open && tab === 'account' && session.token) {
      setLoadingSessions(true);
      api
        .listSessions(session.token)
        .then((res) => setActiveSessions(res.sessions || []))
        .catch(() => setActiveSessions([]))
        .finally(() => setLoadingSessions(false));
      api
        .listEncryptedFiles(session.token)
        .then((res) => setEncryptedFiles(res.files || []))
        .catch(() => setEncryptedFiles([]));
    }
  }, [open, tab, session.token]);

  useEffect(() => {
    if (!open || tab !== 'admin' || !session.admin) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoadingAccounts(true);
      api
        .adminAccounts(session.token, { q: accountsQuery.trim() || undefined, limit: 100, offset: 0 })
        .then((res) => {
          if (cancelled) return;
          setAccounts(res.accounts || []);
          setAccountsTotal(typeof res.total === 'number' ? res.total : (res.accounts || []).length);
          setAccountsHasMore(Boolean(res.has_more));
        })
        .catch((err) => {
          if (cancelled) return;
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : 'Failed to load accounts',
          });
        })
        .finally(() => {
          if (!cancelled) setLoadingAccounts(false);
        });
    }, accountsQuery ? 220 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, session.admin, session.token, accountsQuery]);

  useEffect(() => {
    if (open && tab === 'admin' && session.admin) {
      api
        .adminTestAccountsStatus(session.token)
        .then((res) => setTestAccountsStatus(res))
        .catch(() => null);
    }
  }, [open, tab, session.admin, session.token]);

  if (!open) return null;

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      await onRenameUsername(newUsername.trim());
      setFeedback({ type: 'ok', text: 'Username updated across account & cloud' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update username',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleVisibilityToggle = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      await onToggleMessageVisibility(!session.msg_visible);
      setFeedback({
        type: 'ok',
        text: !session.msg_visible
          ? 'Your username is now visible in Message Search'
          : 'Your username is now hidden from Message Search',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update visibility setting',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (id: string) => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await api.revokeSession(session.token, id);
      setActiveSessions(res.sessions || []);
      setFeedback({ type: 'ok', text: 'Device signed out remotely' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not sign out device',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadEncryptedAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!vaultDek) {
      onRequestUnlockVault?.();
      setFeedback({ type: 'err', text: 'Unlock your encrypted vault before uploading private files.' });
      return;
    }
    setFeedback(null);
    setFileBusy(true);
    try {
      let plainBytes: Uint8Array;
      let mimeType: string;
      if (file.type.startsWith('image/')) {
        const webp = await compressImageToWebpMax2Mb(file);
        plainBytes = webp.bytes;
        mimeType = webp.mimeType;
      } else {
        if (file.size > 2 * 1024 * 1024) {
          throw new Error('Private attachments must be 2 MB or smaller.');
        }
        plainBytes = new Uint8Array(await file.arrayBuffer());
        mimeType = file.type || 'application/octet-stream';
      }
      const fileId = generateFileId();
      const sealed = encryptBinaryFile(session.uid, fileId, vaultDek, plainBytes);
      const res = await api.uploadEncryptedFile(session.token, fileId, mimeType, sealed);
      await putCachedDecryptedFile(session.uid, fileId, mimeType, plainBytes);
      setEncryptedFiles((prev) => [res.file, ...prev]);
      setFeedback({
        type: 'ok',
        text: `Encrypted & stored attachment (${Math.max(1, Math.round(plainBytes.byteLength / 1024))} KB WebP/Binary)`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not encrypt and upload attachment',
      });
    } finally {
      setFileBusy(false);
    }
  };

  const handleOpenEncryptedAttachment = async (meta: EncryptedFileMeta) => {
    if (!vaultDek) {
      onRequestUnlockVault?.();
      setFeedback({ type: 'err', text: 'Unlock your encrypted vault to decrypt attachments.' });
      return;
    }
    setFeedback(null);
    setFileBusy(true);
    try {
      if (previewAttachment?.url) {
        URL.revokeObjectURL(previewAttachment.url);
      }
      const cached = await getCachedDecryptedFile(session.uid, meta.file_id);
      let plainBytes: Uint8Array;
      let mimeType = meta.mime_type || 'application/octet-stream';
      let fromCache = false;
      if (cached) {
        plainBytes = cached.bytes;
        mimeType = cached.mimeType || mimeType;
        fromCache = true;
      } else {
        const cipherBytes = await api.downloadEncryptedFile(session.token, meta.file_id);
        plainBytes = decryptBinaryFile(session.uid, meta.file_id, vaultDek, cipherBytes);
        await putCachedDecryptedFile(session.uid, meta.file_id, mimeType, plainBytes);
      }
      const copy = new Uint8Array(plainBytes.byteLength);
      copy.set(plainBytes);
      const blob = new Blob([copy], { type: mimeType });
      const url = URL.createObjectURL(blob);
      setPreviewAttachment({ fileId: meta.file_id, url, mimeType, fromCache });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not decrypt attachment',
      });
    } finally {
      setFileBusy(false);
    }
  };

  const handleDeleteEncryptedAttachment = async (fileId: string) => {
    setFeedback(null);
    setFileBusy(true);
    try {
      await api.deleteEncryptedFile(session.token, fileId);
      await deleteCachedDecryptedFile(session.uid, fileId);
      if (previewAttachment?.fileId === fileId) {
        URL.revokeObjectURL(previewAttachment.url);
        setPreviewAttachment(null);
      }
      setEncryptedFiles((prev) => prev.filter((f) => f.file_id !== fileId));
      setFeedback({ type: 'ok', text: 'Encrypted attachment removed' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete encrypted attachment',
      });
    } finally {
      setFileBusy(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (newPass.length < 8) {
      setFeedback({ type: 'err', text: 'New password must be at least 8 characters' });
      return;
    }
    if (newPass !== newPass2) {
      setFeedback({ type: 'err', text: 'New passwords do not match' });
      return;
    }
    setBusy(true);
    try {
      await onChangePassword(currPass, newPass);
      setCurrPass('');
      setNewPass('');
      setNewPass2('');
      setFeedback({
        type: 'ok',
        text: 'Password updated & encrypted vault key re-wrapped instantly',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update password',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableE2EE = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onEnableEncryption) return;
    setFeedback(null);
    if (e2eePassphrase.length < 8) {
      setFeedback({ type: 'err', text: 'Enter a password of at least 8 characters to wrap your encrypted vault.' });
      return;
    }
    setBusy(true);
    try {
      const recoveryKey = await onEnableEncryption(e2eePassphrase);
      setE2eePassphrase('');
      setShowEnableE2eeForm(false);
      setGeneratedRecoveryKey(recoveryKey);
      setFeedback({
        type: 'ok',
        text: 'End-to-End Encryption enabled. Save your 26-character Recovery Key safely.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not enable End-to-End Encryption',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableE2EE = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDisableEncryption) return;
    setFeedback(null);
    if (!vaultDek) {
      onRequestUnlockVault?.();
      setFeedback({ type: 'err', text: 'Unlock your vault first so your records can sync to Standard Cloud Sync safely.' });
      return;
    }
    if (hasLocalPassword && !disableAuthInput) {
      setFeedback({ type: 'err', text: 'Enter your current password to switch back to Standard Cloud Sync.' });
      return;
    }
    if (!hasLocalPassword && disableAuthInput.trim().toUpperCase() !== 'DISABLE') {
      setFeedback({ type: 'err', text: 'Type DISABLE to confirm switching to Standard Cloud Sync.' });
      return;
    }
    setBusy(true);
    try {
      await onDisableEncryption(
        hasLocalPassword ? { password: disableAuthInput } : { confirm: disableAuthInput.trim().toUpperCase() }
      );
      setDisableAuthInput('');
      setShowDisableE2eeForm(false);
      setFeedback({
        type: 'ok',
        text: 'Decrypted records synced to Standard Cloud Sync and encrypted vault disabled.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not disable encryption',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!hasLocalPassword && deletePass.trim().toUpperCase() !== 'DELETE') {
      setFeedback({ type: 'err', text: 'Type DELETE to permanently remove your account.' });
      return;
    }
    setBusy(true);
    try {
      await onDeleteAccount(
        hasLocalPassword ? { password: deletePass } : { confirm: deletePass.trim().toUpperCase() }
      );
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete account',
      });
      setBusy(false);
    }
  };

  const handleSavePoliciesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      await onSavePolicies(policyDraft);
      setFeedback({ type: 'ok', text: 'Policies and release settings published' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save policies',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestAccountsAction = async (action: 'launch' | 'delete' | 'purge_legacy') => {
    setFeedback(null);
    setTestAccountsBusy(true);
    try {
      const res = await api.adminManageTestAccounts(session.token, action);
      setTestAccountsStatus(res);
      const refreshedAccounts = await api
        .adminAccounts(session.token, { q: accountsQuery.trim() || undefined, limit: 100, offset: 0 })
        .catch(() => null);
      if (refreshedAccounts?.accounts) {
        setAccounts(refreshedAccounts.accounts);
        setAccountsTotal(
          typeof refreshedAccounts.total === 'number'
            ? refreshedAccounts.total
            : refreshedAccounts.accounts.length
        );
        setAccountsHasMore(Boolean(refreshedAccounts.has_more));
      }
      setFeedback({
        type: 'ok',
        text:
          action === 'launch'
            ? `Authorized ${res.active_count}/${res.total_count} development test accounts (dev1–dev20, password: "${res.default_password_hint}") across all business mini-apps.`
            : action === 'delete'
              ? 'Deleted all development test accounts (dev1–dev20) and removed all their public/private test data.'
              : 'Purged all legacy pitch demo records from public and account stores.',
      });
      onDataMutated?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update test accounts',
      });
    } finally {
      setTestAccountsBusy(false);
    }
  };

  const handleLegacyImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!legacyUrl.trim() || !legacyToken.trim()) {
      setFeedback({ type: 'err', text: 'Enter both Upstash REST URL and REST Token.' });
      return;
    }
    setFeedback(null);
    setLegacyBusy(true);
    try {
      const res = await api.adminImportLegacy(session.token, legacyUrl.trim(), legacyToken.trim());
      setLegacyUrl('');
      setLegacyToken('');
      setFeedback({
        type: 'ok',
        text: `Imported ${res.imported_users} user(s), ${res.imported_ledgers} ledger(s), ${res.imported_market_prices} market price(s), ${res.imported_ads} ad(s).`,
      });
      onDataMutated?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Legacy Upstash import failed',
      });
    } finally {
      setLegacyBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Account, Help & Admin Console"
    >
      <div className="w-full max-w-3xl bg-white rounded-3xl border border-slate-200 shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header & Tabs */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setTab('account');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === 'account' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Settings &amp; Account
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setTab('help');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === 'help' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Help &amp; Legal
            </button>
            {session.admin && (
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setTab('admin');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                  tab === 'admin' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Admin Console
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-[#16A34A]'
                  : 'border-red-200 bg-red-50 text-[#D92B2B]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {tab === 'account' && (
            <>
              {/* Profile & Cloud Sync */}
              <div className="p-4 rounded-xl bg-[#F5F7FA] border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {session.username}{' '}
                    {session.admin && (
                      <span className="ml-1 text-xs font-semibold text-[#1F5FCF]">(Admin)</span>
                    )}
                    {session.role === 'vendor' && (
                      <span className="ml-1 text-xs font-semibold text-[#15803D]">(Vendor)</span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {session.email || 'Verified account'}
                  </p>
                  <p className="text-xs text-slate-600 mt-1.5 tabular-nums">
                    {pendingCount > 0
                      ? `${pendingCount} local edit(s) pending sync`
                      : 'All changes synced with cloud'}
                    {lastSynced ? ` · Last synced ${new Date(lastSynced).toLocaleTimeString()}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={onSyncNow}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60 min-h-[40px]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync Now'}
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              </div>

              {/* Conflict Resolver */}
              {conflicts.length > 0 && (
                <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                    Sync Conflicts ({conflicts.length})
                  </div>
                  <p className="text-xs text-slate-700">
                    Another device edited the same record. Choose which version to keep:
                  </p>
                  <div className="space-y-2">
                    {conflicts.map((c, idx) => (
                      <div
                        key={`${c.kind}-${c.key}-${idx}`}
                        className="p-3 rounded-xl bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="text-xs text-slate-700 min-w-0">
                          <p className="font-semibold text-slate-900">
                            {c.kind} · {c.key}
                          </p>
                          <p className="text-slate-500 truncate">
                            This device: {JSON.stringify(c.mine)}
                          </p>
                          <p className="text-slate-500 truncate">
                            Cloud: {JSON.stringify(c.theirs)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onResolveConflict(c, 'mine')}
                            className="px-3 py-1.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
                          >
                            Keep Mine
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveConflict(c, 'theirs')}
                            className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                          >
                            Keep Cloud
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Message Search Visibility */}
              <div className="p-4 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Eye className="w-4 h-4 text-[#1F5FCF]" />
                    Visible in Message Search
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Allow other users to find your username in Messages or reply to your
                    non-anonymous market price listings.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleVisibilityToggle}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold min-h-[40px] shrink-0 border ${
                    session.msg_visible
                      ? 'bg-[#16A34A] border-[#16A34A] text-white'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {session.msg_visible ? 'Visible: ON' : 'Visible: OFF'}
                </button>
              </div>

              {/* Rename Username with explicit release warning */}
              <form
                onSubmit={handleRename}
                className="p-4 rounded-xl border border-slate-200 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">Display / Login Username</h4>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  <strong>Note:</strong> Once you change your username, your previous username is
                  released and there is no guarantee you can switch back to it if another account
                  claims it.
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    minLength={2}
                    maxLength={30}
                    className="flex-1 min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={busy || newUsername.trim() === session.username}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 min-h-[42px] shrink-0"
                  >
                    Update Username
                  </button>
                </div>
              </form>

              {/* Active Signed-in Devices */}
              <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Laptop className="w-4 h-4 text-[#1F5FCF]" />
                    Where You&apos;re Signed In ({activeSessions.length})
                  </h4>
                  {loadingSessions && <span className="text-xs text-slate-400">Checking...</span>}
                </div>
                {activeSessions.length === 0 ? (
                  <p className="text-xs text-slate-500">Current session active.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {activeSessions.map((s) => (
                      <div
                        key={s.id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {s.device_label}{' '}
                            {s.current && (
                              <span className="ml-1 px-1.5 py-0.5 rounded-md bg-blue-100 text-[#1F5FCF] text-[10px]">
                                This device
                              </span>
                            )}
                          </p>
                          <p className="text-slate-500">
                            Signed in {new Date(s.created).toLocaleDateString()} · Last active{' '}
                            {new Date(s.last_seen).toLocaleString()}
                          </p>
                        </div>
                        {!s.current && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRevokeSession(s.id)}
                            className="px-3 py-1.5 rounded-xl border border-red-200 text-xs font-semibold text-[#D92B2B] hover:bg-red-50 self-start sm:self-center"
                          >
                            Sign Out Device
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Zero-Knowledge Encrypted Vault & Binary R2 Attachments */}
              <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[#1F5FCF]" />
                      Encryption &amp; Sync Mode ({hasVault ? 'Zero-Knowledge E2EE' : 'Standard Cloud Sync'})
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {!hasVault
                        ? 'Standard Cloud Sync is active (automatic multi-device access without a Recovery Key). Enable optional E2EE anytime below.'
                        : vaultDek
                          ? `Unlocked in memory · Vault v${vaultVersion} · Client-side WebP compression + HKDF per-file keys`
                          : 'Vault locked on this page reload — unlock with your password to decrypt or switch modes.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!hasVault && onEnableEncryption && !showEnableE2eeForm && (
                      <button
                        type="button"
                        onClick={() => {
                          setFeedback(null);
                          setShowEnableE2eeForm(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] min-h-[38px]"
                      >
                        Enable End-to-End Encryption
                      </button>
                    )}
                    {hasVault && !vaultDek && onRequestUnlockVault && (
                      <button
                        type="button"
                        onClick={onRequestUnlockVault}
                        className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] min-h-[38px]"
                      >
                        Unlock Vault
                      </button>
                    )}
                    {hasVault && onDisableEncryption && !showDisableE2eeForm && (
                      <button
                        type="button"
                        onClick={() => {
                          setFeedback(null);
                          if (!vaultDek) {
                            onRequestUnlockVault?.();
                            setFeedback({
                              type: 'err',
                              text: 'Unlock your vault first so your records migrate safely to Standard Cloud Sync.',
                            });
                            return;
                          }
                          setShowDisableE2eeForm(true);
                        }}
                        className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 min-h-[38px]"
                      >
                        Disable Encryption (Standard Cloud Sync)
                      </button>
                    )}
                  </div>
                </div>

                {!hasVault && showEnableE2eeForm && onEnableEncryption && (
                  <form
                    onSubmit={handleEnableE2EE}
                    className="rounded-xl border border-blue-200 bg-white p-3.5 space-y-2.5"
                  >
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {hasLocalPassword
                        ? 'Enter your current account password to seal your household ledger into a zero-knowledge encrypted vault and generate a 26-character Recovery Key.'
                        : 'Set a local login & vault password (minimum 8 characters) to wrap your encrypted vault and generate your Recovery Key.'}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={e2eePassphrase}
                        onChange={(e) => setE2eePassphrase(e.target.value)}
                        placeholder={
                          hasLocalPassword
                            ? 'Confirm your account password'
                            : 'Create password (min 8 chars)'
                        }
                        className="flex-1 min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={busy || e2eePassphrase.length < 8}
                        className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50 min-h-[40px]"
                      >
                        {busy ? 'Encrypting...' : 'Activate Encrypted Vault'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEnableE2eeForm(false)}
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 min-h-[40px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {hasVault && showDisableE2eeForm && onDisableEncryption && (
                  <form
                    onSubmit={handleDisableE2EE}
                    className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5"
                  >
                    <p className="text-xs text-amber-950 leading-relaxed">
                      We will sync your decrypted household records to Standard Cloud Sync first so zero data is lost, then remove your encrypted vault envelope.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type={hasLocalPassword ? 'password' : 'text'}
                        value={disableAuthInput}
                        onChange={(e) => setDisableAuthInput(e.target.value)}
                        placeholder={
                          hasLocalPassword
                            ? 'Confirm your password'
                            : 'Type DISABLE to confirm'
                        }
                        className="flex-1 min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={busy || !disableAuthInput}
                        className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50 min-h-[40px]"
                      >
                        {busy ? 'Migrating...' : 'Sync & Disable Encryption'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDisableE2eeForm(false)}
                        className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 min-h-[40px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <div className="text-xs text-slate-600 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      Private Encrypted Attachments ({encryptedFiles.length}) · Max 2 MB WebP
                    </span>
                  </div>
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[36px] ${
                      fileBusy || !vaultDek ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 text-[#1F5FCF]" />
                    <span>{fileBusy ? 'Encrypting...' : 'Encrypt & Upload File'}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf,.txt"
                      disabled={fileBusy || !vaultDek}
                      onChange={handleUploadEncryptedAttachment}
                      className="sr-only"
                    />
                  </label>
                </div>

                {encryptedFiles.length > 0 && (
                  <div className="space-y-1.5">
                    {encryptedFiles.map((f) => (
                      <div
                        key={f.file_id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-mono font-semibold text-slate-800 truncate">
                            {f.file_id.slice(0, 12)}… · {f.mime_type}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {Math.max(1, Math.round(f.size_bytes / 1024))} KB encrypted
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={fileBusy || !vaultDek}
                            onClick={() => handleOpenEncryptedAttachment(f)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-50"
                          >
                            Decrypt
                          </button>
                          <button
                            type="button"
                            disabled={fileBusy}
                            onClick={() => handleDeleteEncryptedAttachment(f.file_id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#D92B2B] hover:bg-red-50"
                            aria-label="Delete encrypted attachment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {previewAttachment && (
                  <div className="rounded-xl border border-blue-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        Decrypted locally {previewAttachment.fromCache ? '(IndexedDB cache)' : '(R2 stream)'}
                      </span>
                      <div className="flex items-center gap-2">
                        <a
                          href={previewAttachment.url}
                          download={`maze-file-${previewAttachment.fileId.slice(0, 8)}`}
                          className="text-[#1F5FCF] font-semibold hover:underline"
                        >
                          Save
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(previewAttachment.url);
                            setPreviewAttachment(null);
                          }}
                          className="text-slate-400 hover:text-slate-700"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    {previewAttachment.mimeType.startsWith('image/') && (
                      <img
                        src={previewAttachment.url}
                        alt="Decrypted encrypted attachment"
                        className="max-h-56 rounded-lg object-contain border border-slate-200 bg-slate-50"
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Change Password or Set Local Password */}
              <form
                onSubmit={handlePasswordChange}
                className="p-4 rounded-xl border border-slate-200 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#1F5FCF]" />
                    {hasLocalPassword ? 'Change Password' : 'Set Local Password (Optional)'}
                  </h4>
                  {!hasLocalPassword && (
                    <span className="text-[11px] font-medium text-slate-500">
                      Signed in with {session.auth_provider === 'phone' ? 'Phone SMS' : 'Google'}
                    </span>
                  )}
                </div>
                <div className={`grid grid-cols-1 ${hasLocalPassword ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-2.5`}>
                  {hasLocalPassword && (
                    <input
                      type="password"
                      value={currPass}
                      onChange={(e) => setCurrPass(e.target.value)}
                      placeholder="Current password"
                      className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  )}
                  <input
                    type="password"
                    value={newPass}
                    onChange={(e) => setNewPass(e.target.value)}
                    placeholder="New password (min 8)"
                    className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="password"
                    value={newPass2}
                    onChange={(e) => setNewPass2(e.target.value)}
                    placeholder="Repeat new password"
                    className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 min-h-[40px]"
                  >
                    {hasLocalPassword ? 'Save New Password' : 'Set Local Password'}
                  </button>
                </div>
              </form>

              {/* Danger Zone */}
              <div className="p-4 rounded-xl border border-red-200 bg-red-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#D92B2B]">
                      Permanent Account &amp; Cloud Data Deletion
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Deletes your household &amp; vendor records, messages, and credentials
                      immediately.
                    </p>
                  </div>
                  {!showDeleteConfirm && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-300 text-xs font-semibold text-[#D92B2B] hover:bg-red-50 min-h-[40px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Account
                    </button>
                  )}
                </div>

                {showDeleteConfirm && (
                  <form onSubmit={handleDeleteAccount} className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type={hasLocalPassword ? 'password' : 'text'}
                      value={deletePass}
                      onChange={(e) => setDeletePass(e.target.value)}
                      placeholder={
                        hasLocalPassword
                          ? 'Confirm your password to delete permanently'
                          : 'Type DELETE to confirm permanent deletion'
                      }
                      className="flex-1 min-h-[42px] rounded-xl border border-red-300 bg-white px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        (hasLocalPassword
                          ? !deletePass
                          : deletePass.trim().toUpperCase() !== 'DELETE')
                      }
                      className="px-4 py-2 rounded-xl bg-[#D92B2B] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50 min-h-[42px]"
                    >
                      Confirm Permanent Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(false)}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 min-h-[42px]"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>
            </>
          )}

          {tab === 'help' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700">
                  <p className="font-bold text-slate-900">
                    Maze® App v{APP_VERSION} · Latest Release: v{policies.latest_android_version}
                  </p>
                  <p className="mt-0.5">
                    {COMPANY_NAME} · {COMPANY_ADDRESS} · Support: {SUPPORT_EMAIL} / {SUPPORT_PHONE}
                  </p>
                </div>
                {onOpenDownloads && isBuiltinReleasePortalUrl(policies.android_download_url) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenDownloads();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0]"
                  >
                    Open Release Portal
                  </button>
                ) : (
                  <a
                    href={resolveLiveDownloadUrl(policies.android_download_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0]"
                  >
                    Open Release Portal
                  </a>
                )}
              </div>

              <div className="space-y-3">
                <div className="p-4 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h4 className="text-sm font-bold text-slate-900">User &amp; Setup Guide</h4>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextPdf(
                          'Maze (Nyumba Yangu) - User & Setup Guide',
                          `Version ${APP_VERSION} | Support: ${SUPPORT_EMAIL}`,
                          [{ heading: 'Setup & Installation Guide', body: policies.setup_guide }],
                          'Maze_User_and_Setup_Guide.pdf'
                        )
                      }
                      className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                    >
                      Download PDF
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {policies.setup_guide}
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h4 className="text-sm font-bold text-slate-900">
                      Privacy &amp; Advertising Policy
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextPdf(
                          'Maze (Nyumba Yangu) - Privacy & Advertising Policy',
                          `${COMPANY_NAME} | ${COMPANY_ADDRESS}`,
                          [
                            {
                              heading: 'Privacy Policy (Kenya DPA 2019)',
                              body: policies.privacy_policy,
                            },
                            { heading: 'Advertising Policy', body: policies.ad_policy },
                          ],
                          'Maze_Privacy_Policy.pdf'
                        )
                      }
                      className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                    >
                      Download PDF
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {policies.privacy_policy}
                    {'\n\n'}
                    {policies.ad_policy}
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h4 className="text-sm font-bold text-slate-900">Terms of Service &amp; EULA</h4>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextPdf(
                          'Maze (Nyumba Yangu) - Terms of Service & EULA',
                          `${COMPANY_NAME} | ${COMPANY_ADDRESS}`,
                          [{ heading: 'Terms of Service & EULA', body: policies.terms_of_service }],
                          'Maze_Terms_of_Service.pdf'
                        )
                      }
                      className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                    >
                      Download PDF
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {policies.terms_of_service}
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 text-center">{COPYRIGHT_NOTICE}</p>
            </div>
          )}

          {tab === 'admin' && session.admin && (
            <div className="space-y-6">
              {/* Strict Privacy Directory: Username + Email ONLY */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-[#F5F7FA] border-b border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Registered Accounts Directory ({accountsTotal ?? accounts.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Privacy protected: displays username, email &amp; verification status only.
                      </p>
                    </div>
                    {loadingAccounts && <span className="text-xs text-slate-500">Loading...</span>}
                  </div>
                  <input
                    type="search"
                    value={accountsQuery}
                    onChange={(e) => setAccountsQuery(e.target.value)}
                    placeholder="Search registered accounts by username or email..."
                    className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#1F5FCF]"
                  />
                </div>
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {accounts.length === 0 && !loadingAccounts && (
                    <div className="px-4 py-6 text-center text-xs text-slate-500">
                      No matching registered accounts.
                    </div>
                  )}
                  {accounts.map((acc) => (
                    <div
                      key={acc.uid}
                      className="px-4 py-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {acc.username}{' '}
                          {acc.admin && <span className="text-[#1F5FCF]">(Admin)</span>}
                          {acc.role === 'vendor' && (
                            <span className="text-[#15803D]">(Vendor)</span>
                          )}
                          {isTestAccountUid(acc.uid) && (
                            <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold border border-indigo-200">
                              Test Account
                            </span>
                          )}
                        </p>
                        <p className="text-slate-500">{acc.email || 'No email'}</p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-xl text-[11px] font-semibold ${
                          acc.email_verified
                            ? 'bg-emerald-50 text-[#16A34A]'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {acc.email_verified ? 'Verified' : 'Unverified'}
                      </span>
                    </div>
                  ))}
                  {accountsHasMore && (
                    <div className="px-4 py-2.5 bg-slate-50 flex items-center justify-center">
                      <button
                        type="button"
                        disabled={loadingMoreAccounts}
                        onClick={async () => {
                          setLoadingMoreAccounts(true);
                          try {
                            const next = await api.adminAccounts(session.token, {
                              q: accountsQuery.trim() || undefined,
                              limit: 100,
                              offset: accounts.length,
                            });
                            setAccounts((prev) => [...prev, ...(next.accounts || [])]);
                            setAccountsTotal(
                              typeof next.total === 'number'
                                ? next.total
                                : accounts.length + (next.accounts || []).length
                            );
                            setAccountsHasMore(Boolean(next.has_more));
                          } catch (err) {
                            setFeedback({
                              type: 'err',
                              text: err instanceof Error ? err.message : 'Failed to load more accounts',
                            });
                          } finally {
                            setLoadingMoreAccounts(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        {loadingMoreAccounts
                          ? 'Loading more...'
                          : `Load more (${accounts.length} of ${accountsTotal ?? '?'})`}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Policies & Release Version Editor */}
              <form
                onSubmit={handleSavePoliciesSubmit}
                className="p-4 rounded-xl border border-slate-200 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">
                  Release Portal &amp; Legal Policies
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Latest App Version
                    </label>
                    <input
                      type="text"
                      value={policyDraft.latest_android_version}
                      onChange={(e) =>
                        setPolicyDraft((s) => ({ ...s, latest_android_version: e.target.value }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Download URL
                    </label>
                    <input
                      type="url"
                      value={policyDraft.android_download_url}
                      onChange={(e) =>
                        setPolicyDraft((s) => ({ ...s, android_download_url: e.target.value }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Setup &amp; Installation Guide
                  </label>
                  <textarea
                    rows={4}
                    value={policyDraft.setup_guide}
                    onChange={(e) =>
                      setPolicyDraft((s) => ({ ...s, setup_guide: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50 min-h-[40px]"
                  >
                    {busy ? 'Publishing...' : 'Publish Policies'}
                  </button>
                </div>
              </form>

              {/* Development Test Accounts (dev1–dev20) Lifecycle & Legacy Mock Purge */}
              <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Development Test Accounts (dev1–dev20)
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Authorize 20 test accounts (Development 1 to Development 20; usernames{' '}
                      <span className="font-mono font-semibold text-slate-800">dev1</span>–
                      <span className="font-mono font-semibold text-slate-800">dev20</span>, default password{' '}
                      <span className="font-mono font-semibold text-slate-800">
                        {testAccountsStatus?.default_password_hint || 'development'}
                      </span>
                      ) to open businesses across all mini-apps including Real Estate, publish listings, events, ads &amp; community prices. Delete anytime to wipe all test accounts and their public data, then relaunch for future benchmarks or surveys.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0 ${
                      (testAccountsStatus?.active_count || 0) > 0
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {testAccountsStatus
                      ? `${testAccountsStatus.active_count} / ${testAccountsStatus.total_count} Active`
                      : 'Loading...'}
                  </span>
                </div>

                {testAccountsStatus && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                      <span className="text-slate-500">Test Listings</span>
                      <p className="font-mono font-bold text-slate-900">
                        {testAccountsStatus.data_counts.vendor_listings}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                      <span className="text-slate-500">Market Prices</span>
                      <p className="font-mono font-bold text-slate-900">
                        {testAccountsStatus.data_counts.market_prices}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                      <span className="text-slate-500">Events / Ads</span>
                      <p className="font-mono font-bold text-slate-900">
                        {testAccountsStatus.data_counts.events} / {testAccountsStatus.data_counts.ads}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                      <span className="text-slate-500">Legacy Mock Data</span>
                      <p className="font-mono font-bold text-slate-900">
                        {testAccountsStatus.legacy_pitch_count}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={testAccountsBusy}
                    onClick={() => handleTestAccountsAction('launch')}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 min-h-[40px]"
                  >
                    {testAccountsBusy
                      ? 'Working...'
                      : (testAccountsStatus?.active_count || 0) > 0
                        ? 'Relaunch / Sync dev1–dev20'
                        : 'Authorize & Launch dev1–dev20'}
                  </button>
                  <button
                    type="button"
                    disabled={testAccountsBusy || (testAccountsStatus?.active_count || 0) === 0}
                    onClick={() => handleTestAccountsAction('delete')}
                    className="px-4 py-2 rounded-xl border border-red-300 bg-white text-xs font-semibold text-[#D92B2B] hover:bg-red-50 disabled:opacity-50 min-h-[40px]"
                  >
                    Delete Test Accounts &amp; Data
                  </button>
                  <button
                    type="button"
                    disabled={testAccountsBusy}
                    onClick={() => handleTestAccountsAction('purge_legacy')}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[40px]"
                  >
                    Purge Legacy Mock Data
                  </button>
                  {testAccountsStatus && (
                    <button
                      type="button"
                      onClick={() => setShowTestAccountsList((v) => !v)}
                      className="ml-auto text-xs font-semibold text-indigo-700 hover:underline px-2 py-1"
                    >
                      {showTestAccountsList ? 'Hide Roster' : 'View dev1–dev20 Roster'}
                    </button>
                  )}
                </div>

                {showTestAccountsList && testAccountsStatus && (
                  <div className="mt-2 rounded-xl border border-indigo-200 bg-white divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {testAccountsStatus.accounts.map((acc) => (
                      <div
                        key={acc.uid}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            <span className="font-mono text-indigo-700">{acc.username}</span> ·{' '}
                            {acc.shop_name}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {acc.business_type} · {acc.town}, {acc.county}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono text-slate-500">
                            {acc.listings_count}L · {acc.market_prices_count}P · {acc.events_count}E ·{' '}
                            {acc.ads_count}A
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold ${
                              acc.active
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {acc.active ? 'Active' : 'Removed'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Legacy Upstash Migration Import */}
              <form
                onSubmit={handleLegacyImport}
                className="p-4 rounded-xl border border-slate-200 space-y-3"
              >
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Legacy Upstash Migration Import
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Import accounts, household ledgers, market prices, and ads from an existing Upstash Redis REST store without disturbing Vercel.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Upstash REST URL
                    </label>
                    <input
                      type="url"
                      value={legacyUrl}
                      onChange={(e) => setLegacyUrl(e.target.value)}
                      placeholder="https://....upstash.io"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Upstash REST Token
                    </label>
                    <input
                      type="password"
                      value={legacyToken}
                      onChange={(e) => setLegacyToken(e.target.value)}
                      placeholder="AXXX..."
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={legacyBusy}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 min-h-[40px]"
                  >
                    {legacyBusy ? 'Importing...' : 'Run Legacy Import'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      <RecoveryKeyModal
        open={Boolean(generatedRecoveryKey)}
        username={session.username}
        recoveryKey={generatedRecoveryKey}
        onConfirmSaved={() => setGeneratedRecoveryKey('')}
      />
    </div>
  );
};
