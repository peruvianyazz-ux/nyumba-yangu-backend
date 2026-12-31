import React, { useEffect, useMemo, useState } from 'react';
import { PasswordInput } from './ui/PasswordInput.tsx';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Download,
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
import { SearchWidget } from './ui/SearchWidget.tsx';
import { UiPreferencesPanel } from './UiPreferencesPanel.tsx';
import { HelpFaqPanel } from './HelpFaqPanel.tsx';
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
import { AdminFullConsole } from './AdminFullConsole.tsx';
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
  BUSINESS_VERTICALS,
  type BusinessVerticalId,
} from '../shared/businessVerticals.ts';
import {
  BUSINESS_VERTICAL_GUIDES,
  PLATFORM_AND_GENERAL_DOCS,
  buildFullUserManualText,
  listAllVerticalDocGuides,
} from '../shared/appDocumentation.ts';
import { validateUsernamePolicy } from '../shared/usernamePolicy.ts';
import { canManageSensitiveAccountSettings } from './business/roleSignInModel.ts';

function resolveVerticalDocId(raw?: string | null): BusinessVerticalId {
  if (raw && BUSINESS_VERTICALS.some((v) => v.id === raw)) {
    return raw as BusinessVerticalId;
  }
  return 'Shopping';
}
import {
  type ActiveSessionInfo,
  type EncryptedFileMeta,
  type PlatformPricingConfig,
  type Policies,
  type SessionInfo,
  type SyncConflict,
} from '../shared/types.ts';

interface AccountAndHelpModalProps {
  open: boolean;
  initialTab?: 'account' | 'help' | 'admin';
  onClose: () => void;
  session: SessionInfo;
  /** Role captured from the verified company sign-in; null means unknown and is denied by default. */
  staffRole?: string | null;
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
  onPricingUpdated?: (nextPricing: PlatformPricingConfig) => void;
  onOpenDownloads?: () => void;
  /** Opens a screen by navigation target (for example `business:sales`) from a Help answer. */
  onHelpNavigate?: (target: string) => void;
  /** Sends a question the local FAQ could not answer to support. */
  onHelpAskSupport?: (question: string) => void;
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
  staffRole = null,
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
  onPricingUpdated,
  onOpenDownloads,
  onHelpNavigate,
  onHelpAskSupport,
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
  const [helpSection, setHelpSection] = useState<
    'setup' | 'household' | 'business' | 'verticals' | 'troubleshooting' | 'legal'
  >(() => (session.role === 'vendor' ? 'verticals' : 'setup'));
  const [helpQuery, setHelpQuery] = useState('');
  const [selectedVerticalDoc, setSelectedVerticalDoc] = useState<BusinessVerticalId>(() =>
    resolveVerticalDocId(session.vendor_profile?.business_type)
  );

  const hasLocalPassword = session.has_local_password !== false;
  const hasVault = Boolean(session.vault_envelope);
  const canManageSensitiveSettings = canManageSensitiveAccountSettings(session.role, session.admin, staffRole);

  const activeVerticalDoc = useMemo(
    () => BUSINESS_VERTICAL_GUIDES[selectedVerticalDoc] || BUSINESS_VERTICAL_GUIDES.Shopping,
    [selectedVerticalDoc]
  );

  const filteredGeneralDocs = useMemo(() => {
    const q = helpQuery.trim().toLowerCase();
    return PLATFORM_AND_GENERAL_DOCS.filter((item) => {
      if (!q && helpSection !== 'legal' && helpSection !== 'verticals') {
        return item.category === helpSection;
      }
      if (!q) return false;
      const hay = `${item.title} ${item.summary} ${item.steps.join(' ')} ${(item.tips || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [helpQuery, helpSection]);

  const filteredVerticalDocs = useMemo(() => {
    const q = helpQuery.trim().toLowerCase();
    const all = listAllVerticalDocGuides();
    if (!q) return all;
    return all.filter((g) => {
      const hay = `${g.id} ${g.title} ${g.idealFor} ${g.inventorySetup.join(' ')} ${g.purchasesAndExpenses} ${g.posAndOperations} ${g.taxAndComplianceTip}`.toLowerCase();
      return hay.includes(q);
    });
  }, [helpQuery]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setNewUsername(session.username);
      setFeedback(null);
      setShowDeleteConfirm(false);
      setDeletePass('');
      setShowEnableE2eeForm(false);
      setE2eePassphrase('');
      setShowDisableE2eeForm(false);
      setDisableAuthInput('');
      if (session.vendor_profile?.business_type) {
        setSelectedVerticalDoc(resolveVerticalDocId(session.vendor_profile.business_type));
      }
    }
  }, [open, initialTab, session.username, session.vendor_profile?.business_type]);

  useEffect(() => {
    if (open && tab === 'account' && session.token && canManageSensitiveSettings) {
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
  }, [open, tab, session.token, canManageSensitiveSettings]);

  if (!open) return null;

  if (tab === 'admin' && session.admin) {
    return (
      <AdminFullConsole
        session={session}
        policies={policies}
        onClose={onClose}
        onSwitchTab={(nextTab) => {
          setFeedback(null);
          setTab(nextTab);
        }}
        onSavePolicies={onSavePolicies}
        onPricingSaved={onPricingUpdated}
        onDataMutated={onDataMutated}
      />
    );
  }

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSensitiveSettings) return;
    setFeedback(null);
    const check = validateUsernamePolicy(newUsername, { allowAdminOwned: Boolean(session.admin) });
    if (!check.ok) {
      setFeedback({ type: 'err', text: check.error });
      return;
    }
    setBusy(true);
    try {
      await onRenameUsername(check.username);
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
    if (!canManageSensitiveSettings) return;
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
    if (!canManageSensitiveSettings) return;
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
    if (!canManageSensitiveSettings) return;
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
    if (!canManageSensitiveSettings) return;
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
    if (!canManageSensitiveSettings) return;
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

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col w-full h-full bg-[#F8F8F8] dark:bg-black text-[#141414] dark:text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Account, Help & Admin Console"
    >
      <div className="w-full h-full flex flex-col min-h-0">
        {/* Full-Screen Sticky Header & Tabs */}
        <div className="w-full border-b border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] shrink-0">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-2 sm:gap-3">
            <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-stretch gap-1 sm:gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setTab('account');
                }}
                className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold min-w-0 transition-colors ${
                  tab === 'account'
                    ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                    : 'text-[#7A7A7E] dark:text-[#B4B4BA] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Settings<span className="hidden sm:inline"> &amp; Account</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setTab('help');
                }}
                className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold min-w-0 transition-colors ${
                  tab === 'help'
                    ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                    : 'text-[#7A7A7E] dark:text-[#B4B4BA] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Help &amp; Legal</span>
              </button>
              {session.admin && (
                <button
                  type="button"
                  onClick={() => {
                    setFeedback(null);
                    setTab('admin');
                  }}
                  className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold min-w-0 transition-colors ${
                    tab === 'admin'
                      ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                      : 'text-[#7A7A7E] dark:text-[#B4B4BA] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Admin<span className="hidden sm:inline"> Console</span>
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="p-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white hover:opacity-80 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Full-Screen Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-4">
          {feedback && (
            <div
              className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-300 bg-emerald-50 text-[#15803D] dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-red-300 bg-red-50 text-[#D92B2B] dark:border-red-700/60 dark:bg-red-950/50 dark:text-red-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {tab === 'account' && (
            <>
              {/* Profile & Cloud Sync */}
              <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-base font-bold text-[#141414] dark:text-white">
                    {session.username}{' '}
                    {session.admin && (
                      <span className="ml-1 text-xs font-semibold text-[#141414] dark:text-white">(Admin)</span>
                    )}
                    {session.role === 'vendor' && (
                      <span className="ml-1 text-xs font-semibold text-[#15803D] dark:text-emerald-400">(Vendor)</span>
                    )}
                  </p>
                  <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] mt-0.5">
                    {session.email || 'Verified account'}
                  </p>
                  <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] mt-1.5 tabular-nums">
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-60 min-h-[40px]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync Now'}
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white hover:opacity-90 min-h-[40px]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              </div>

              {/* Conflict Resolver */}
              {conflicts.length > 0 && (
                <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#141414] dark:text-white">
                    <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                    Sync Conflicts ({conflicts.length})
                  </div>
                  <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">
                    Another device edited the same record. Choose which version to keep:
                  </p>
                  <div className="space-y-2">
                    {conflicts.map((c, idx) => (
                      <div
                        key={`${c.kind}-${c.key}-${idx}`}
                        className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-amber-200 dark:border-[#2C2C2E] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="text-xs min-w-0">
                          <p className="font-semibold text-[#141414] dark:text-white">
                            {c.kind} · {c.key}
                          </p>
                          <p className="text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                            This device: {JSON.stringify(c.mine)}
                          </p>
                          <p className="text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                            Cloud: {JSON.stringify(c.theirs)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onResolveConflict(c, 'mine')}
                            className="px-3 py-1.5 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
                          >
                            Keep Mine
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveConflict(c, 'theirs')}
                            className="px-3 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] text-xs font-semibold text-[#141414] dark:text-white"
                          >
                            Keep Cloud
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

{/* Visibility Toggle Switch */}
{canManageSensitiveSettings && (
<div className="p-4 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-[#141414] dark:text-white flex items-center gap-1.5">
                    <Eye className="w-4 h-4 text-[#141414] dark:text-white shrink-0" />
                    <span>Visibility</span>
                  </h4>
                  <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] mt-0.5">
                    Allow other users to find your username in Messages or reply to your listings.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(session.msg_visible)}
                  aria-label="Visibility"
                  disabled={busy}
                  onClick={handleVisibilityToggle}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414] dark:focus-visible:outline-white disabled:opacity-60 ${
                    session.msg_visible
                      ? 'bg-[#22C55E] border-[#22C55E]'
                      : 'bg-[#E5E5E7] border-[#D4D4D8] dark:bg-[#262626] dark:border-[#3F3F46]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                      session.msg_visible ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              )}

                            {/* Collapsed Section 1: Appearance & Language */}
              <UiPreferencesPanel />

{/* Collapsed Section 2: Combined Username & Password */}
{canManageSensitiveSettings && (
<details className="rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-bold text-[#141414] dark:text-white [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 shrink-0" />
                    <span>Username &amp; Password</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                    <span className="group-open:hidden">@{session.username}</span>
                    <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
                  </span>
                </summary>
                <div className="border-t border-[#E5E5E7] dark:border-[#2C2C2E] p-4 space-y-4">
                  <form
                    onSubmit={handleRename}
                    className="p-4 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] space-y-3"
                  >
                    <h4 className="text-sm font-bold text-[#141414] dark:text-white">Display / Login Username</h4>
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-700/50 text-xs text-amber-900 dark:text-amber-200">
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
                        className="flex-1 min-h-[42px] rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm text-[#141414] dark:text-white"
                      />
                      <button
                        type="submit"
                        disabled={busy || newUsername.trim() === session.username}
                        className="px-4 py-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] text-xs font-semibold text-[#141414] dark:text-white hover:opacity-85 disabled:opacity-50 min-h-[42px] shrink-0"
                      >
                        Update Username
                      </button>
                    </div>
                  </form>

                  <form
                    onSubmit={handlePasswordChange}
                    className="p-4 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[#141414] dark:text-white flex items-center gap-2">
                        <KeyRound className="w-4 h-4 shrink-0" />
                        {hasLocalPassword ? 'Change Password' : 'Set Local Password (Optional)'}
                      </h4>
                      {!hasLocalPassword && (
                        <span className="text-[11px] font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                          Signed in with {session.auth_provider === 'phone' ? 'Phone SMS' : 'Google'}
                        </span>
                      )}
                    </div>
                    <div className={`grid grid-cols-1 ${hasLocalPassword ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-2.5`}>
                      {hasLocalPassword && (
                        <PasswordInput
                          value={currPass}
                          onChange={(e) => setCurrPass(e.target.value)}
                          placeholder="Current password"
                          className="min-h-[42px] rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm text-[#141414] dark:text-white"
                        />
                      )}
                      <PasswordInput
                        value={newPass}
                        onChange={(e) => setNewPass(e.target.value)}
                        placeholder="New password (min 8)"
                        className="min-h-[42px] rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm text-[#141414] dark:text-white"
                      />
                      <PasswordInput
                        value={newPass2}
                        onChange={(e) => setNewPass2(e.target.value)}
                        placeholder="Repeat new password"
                        className="min-h-[42px] rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm text-[#141414] dark:text-white"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={busy}
                        className="px-4 py-2 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-50 min-h-[40px]"
                      >
                        {hasLocalPassword ? 'Save New Password' : 'Set Local Password'}
                      </button>
                    </div>
                  </form>
                </div>
              </details>

              )}

              {/* Collapsed Section 3: Signed-in Devices */}
{canManageSensitiveSettings && (
<details className="rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-bold text-[#141414] dark:text-white [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2">
                    <Laptop className="w-4 h-4 shrink-0" />
                    <span>Signed-in devices ({activeSessions.length})</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                    <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
                  </span>
                </summary>
                <div className="border-t border-[#E5E5E7] dark:border-[#2C2C2E] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#7A7A7E] dark:text-[#B4B4BA]">
                      Active Sessions ({activeSessions.length})
                    </h4>
                    {loadingSessions && <span className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">Checking...</span>}
                  </div>
                  {activeSessions.length === 0 ? (
                    <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">Current session active.</p>
                  ) : (
                    <div className="divide-y divide-[#E5E5E7] dark:divide-[#2C2C2E]">
                      {activeSessions.map((s) => (
                        <div
                          key={s.id}
                          className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-[#141414] dark:text-white">
                              {s.device_label}{' '}
                              {s.current && (
                                <span className="ml-1 px-1.5 py-0.5 rounded-md bg-[#F0F0F2] dark:bg-[#1C1C1E] text-[#141414] dark:text-white text-[10px]">
                                  This device
                                </span>
                              )}
                            </p>
                            <p className="text-[#7A7A7E] dark:text-[#B4B4BA]">
                              Signed in {new Date(s.created).toLocaleDateString()} · Last active{' '}
                              {new Date(s.last_seen).toLocaleString()}
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-[#77777D] dark:text-[#A7A7AE]">
                              {[s.device_type, s.os && [s.os, s.os_version].filter(Boolean).join(' '), s.browser && [s.browser, s.browser_version].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Device details unavailable'}
                              {s.device_name ? ` · ${s.device_name}` : ''}
                            </p>
                            {s.firmware && <p className="text-[10px] text-[#88888E] dark:text-[#9999A0]">Firmware: {s.firmware}</p>}
                          </div>
                          {!s.current && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRevokeSession(s.id)}
                              className="px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-800 text-xs font-semibold text-[#D92B2B] hover:bg-red-50 dark:hover:bg-red-950/30 self-start sm:self-center"
                            >
                              Sign Out Device
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </details>

              )}

              {/* Collapsed Section 4: Encryption & Sync Mode */}
{canManageSensitiveSettings && (
<details className="rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-bold text-[#141414] dark:text-white [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Encryption &amp; Sync Mode</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                    <span className="group-open:hidden">
                      {hasVault ? 'E2EE' : 'Standard'}
                    </span>
                    <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
                  </span>
                </summary>
                <div className="border-t border-[#E5E5E7] dark:border-[#2C2C2E] p-4 space-y-3 bg-[#F8F8F8] dark:bg-[#141414] rounded-b-2xl">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#141414] dark:text-white flex items-center gap-2">
                        <Lock className="w-4 h-4 shrink-0" />
                        {hasVault ? 'Zero-Knowledge E2EE' : 'Standard Cloud Sync'}
                      </h4>
                      <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] mt-0.5">
                        {!hasVault
                          ? 'Standard Cloud Sync is active. Enable optional end-to-end encryption anytime below.'
                          : vaultDek
                            ? `Unlocked in memory · Vault v${vaultVersion}`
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
                          className="px-3.5 py-2 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 min-h-[38px]"
                        >
                          Enable End-to-End Encryption
                        </button>
                      )}
                      {hasVault && !vaultDek && onRequestUnlockVault && (
                        <button
                          type="button"
                          onClick={onRequestUnlockVault}
                          className="px-3.5 py-2 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 min-h-[38px]"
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
                          className="px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:opacity-90 min-h-[38px]"
                        >
                          Disable Encryption (Standard Cloud Sync)
                        </button>
                      )}
                    </div>
                  </div>

                  {!hasVault && showEnableE2eeForm && onEnableEncryption && (
                    <form
                      onSubmit={handleEnableE2EE}
                      className="rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] p-3.5 space-y-2.5"
                    >
                      <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] leading-relaxed">
                        {hasLocalPassword
                          ? 'Enter your current account password to seal your household ledger and generate a 26-character Recovery Key.'
                          : 'Set a local login & vault password (minimum 8 characters) to generate your Recovery Key.'}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <PasswordInput
                          value={e2eePassphrase}
                          onChange={(e) => setE2eePassphrase(e.target.value)}
                          placeholder={
                            hasLocalPassword
                              ? 'Confirm your account password'
                              : 'Create password (min 8 chars)'
                          }
                          className="flex-1 min-h-[40px] rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] px-3 py-2 text-sm"
                        />
                        <button
                          type="submit"
                          disabled={busy || e2eePassphrase.length < 8}
                          className="px-4 py-2 rounded-xl bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-50 min-h-[40px]"
                        >
                          {busy ? 'Encrypting...' : 'Activate Encrypted Vault'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowEnableE2eeForm(false)}
                          className="px-3 py-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] text-xs font-semibold min-h-[40px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {hasVault && showDisableE2eeForm && onDisableEncryption && (
                    <form
                      onSubmit={handleDisableE2EE}
                      className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-2.5"
                    >
                      <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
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
                          className="flex-1 min-h-[40px] rounded-xl border border-amber-300 bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm"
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
                          className="px-3 py-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] text-xs font-semibold min-h-[40px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E5E7] dark:border-[#2C2C2E]">
                    <div className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>
                        Private Encrypted Attachments ({encryptedFiles.length}) · Max 2 MB WebP
                      </span>
                    </div>
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] text-xs font-semibold text-[#141414] dark:text-white min-h-[36px] ${
                        fileBusy || !vaultDek ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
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
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-[#141414] dark:text-white truncate">
                              {f.file_id.slice(0, 12)}… · {f.mime_type}
                            </p>
                            <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] tabular-nums">
                              {Math.max(1, Math.round(f.size_bytes / 1024))} KB encrypted
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={fileBusy || !vaultDek}
                              onClick={() => handleOpenEncryptedAttachment(f)}
                              className="px-2.5 py-1 rounded-lg border border-[#E5E5E7] dark:border-[#2C2C2E] text-[#141414] dark:text-white font-semibold disabled:opacity-50"
                            >
                              Decrypt
                            </button>
                            <button
                              type="button"
                              disabled={fileBusy}
                              onClick={() => handleDeleteEncryptedAttachment(f.file_id)}
                              className="p-1.5 rounded-lg text-[#7A7A7E] hover:text-[#D92B2B]"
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
                    <div className="rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">
                          Decrypted locally
                        </span>
                        <div className="flex items-center gap-2">
                          <a
                            href={previewAttachment.url}
                            download={`maze-file-${previewAttachment.fileId.slice(0, 8)}`}
                            className="font-semibold hover:underline"
                          >
                            Save
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(previewAttachment.url);
                              setPreviewAttachment(null);
                            }}
                            className="text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                      {previewAttachment.mimeType.startsWith('image/') && (
                        <img
                          src={previewAttachment.url}
                          alt="Decrypted encrypted attachment"
                          className="max-h-56 rounded-lg object-contain border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-black"
                        />
                      )}
                    </div>
                  )}
                </div>
              </details>

              )}

              {/* Danger Zone */}
{canManageSensitiveSettings && (
<div className="p-4 rounded-xl border border-red-200 dark:border-[#881337] bg-red-50/40 dark:bg-[#4C0519]/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#D92B2B] dark:text-[#FDA4AF]">
                      Permanent Account &amp; Cloud Data Deletion
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-[#B4B4BA] mt-0.5">
                      Deletes your household &amp; vendor records, messages, and credentials
                      immediately.
                    </p>
                  </div>
                  {!showDeleteConfirm && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      className="inline-flex whitespace-nowrap items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-300 dark:border-[#881337] text-xs font-semibold text-[#D92B2B] dark:text-[#FDA4AF] hover:bg-red-50 dark:hover:bg-[#4C0519] min-h-[40px]"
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
                      className="flex-1 min-h-[42px] rounded-xl border border-red-300 dark:border-[#881337] bg-white dark:bg-[#0A0A0A] px-3 py-2 text-sm text-[#141414] dark:text-white"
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
                      className="px-3 py-2 rounded-xl border border-slate-300 dark:border-[#2C2C2E] bg-white dark:bg-[#141414] text-xs font-semibold text-slate-700 dark:text-white min-h-[42px]"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>
              )}

                          </>
          )}

          {tab === 'help' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-blue-50 dark:bg-[#141414] border border-blue-200 dark:border-[#2C2C2E] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700 dark:text-[#B4B4BA]">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Maze® App v{APP_VERSION} · Latest Release: v{policies.latest_android_version}
                  </p>
                  <p className="mt-0.5">
                    {COMPANY_NAME} · {COMPANY_ADDRESS} · Support: {SUPPORT_EMAIL} / {SUPPORT_PHONE}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextPdf(
                        'Maze Household & Business - Complete User Handbook',
                        `Version ${APP_VERSION} | Custom Guides for All 21 Business Types`,
                        [
                          {
                            heading: 'Complete User Handbook & 21 Business Type Guides',
                            body: buildFullUserManualText(selectedVerticalDoc),
                          },
                        ],
                        'Maze_Complete_User_Handbook.pdf'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-300 dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] text-[#1F5FCF] dark:text-[#93C5FD] text-xs font-semibold hover:bg-blue-50 dark:hover:bg-[#1C1C1E] whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    Full Handbook PDF
                  </button>
                  {onOpenDownloads && isBuiltinReleasePortalUrl(policies.android_download_url) ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenDownloads();
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] dark:bg-white text-white dark:text-black text-xs font-semibold hover:bg-[#194EB0] dark:hover:opacity-90 whitespace-nowrap shrink-0"
                    >
                      Open Release Portal
                    </button>
                  ) : (
                    <a
                      href={resolveLiveDownloadUrl(policies.android_download_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-xl bg-[#1F5FCF] dark:bg-white text-white dark:text-black text-xs font-semibold hover:bg-[#194EB0] dark:hover:opacity-90 whitespace-nowrap shrink-0"
                    >
                      Open Release Portal
                    </a>
                  )}
                </div>
              </div>

              <HelpFaqPanel onNavigate={onHelpNavigate} onAskFallback={onHelpAskSupport} />

              {/* Search & Section Filter */}
              <div className="space-y-2.5">
                <SearchWidget
                  variant="storefront"
                  mode="inline"
                  prioritizeCtrlK
                  shortcutPriority={30}
                  value={helpQuery}
                  onChange={setHelpQuery}
                  placeholder="Search setup, GPS permissions, eTIMS, POS, or any business type..."
                  label="Search documentation"
                  ariaLabel="Search User Documentation"
                  clearButtonLabel="Clear"
                  className="w-full"
                />

                <div className="grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-wrap items-stretch gap-1.5">
                  {(
                    [
                      ['setup', 'Setup & Accounts'],
                      ['household', 'Household Guide'],
                      ['business', 'Business & POS'],
                      ['verticals', '21 Business Types'],
                      ['troubleshooting', 'Troubleshooting'],
                      ['legal', 'Policies & EULA'],
                    ] as const
                  ).map(([secKey, label]) => (
                    <button
                      key={secKey}
                      type="button"
                      onClick={() => {
                        setHelpQuery('');
                        setHelpSection(secKey);
                      }}
                      className={`px-2.5 py-2 rounded-xl text-xs font-semibold min-w-0 truncate text-center transition-colors ${
                        !helpQuery.trim() && helpSection === secKey
                          ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                          : 'bg-[#F0F0F2] dark:bg-[#141414] text-[#7A7A7E] dark:text-[#B4B4BA] hover:text-[#141414] dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* General Handbook Sections (or Search Results) */}
              {(helpQuery.trim() ||
                helpSection === 'setup' ||
                helpSection === 'household' ||
                helpSection === 'business' ||
                helpSection === 'troubleshooting') && (
                <div className="space-y-3">
                  {filteredGeneralDocs.map((sec) => (
                    <div key={sec.id} className="p-4 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-[#141414] dark:text-white">{sec.title}</h4>
                          <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] mt-0.5">{sec.summary}</p>
                        </div>
                        <BookOpen className="w-4 h-4 text-[#141414] dark:text-white shrink-0 mt-0.5" />
                      </div>
                      <ul className="space-y-1.5 text-xs text-[#141414] dark:text-[#E4E4E7] list-disc pl-5 leading-relaxed">
                        {sec.steps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ul>
                      {sec.tips && sec.tips.length > 0 && (
                        <div className="rounded-xl bg-[#F0F0F2] dark:bg-[#141414] border border-[#E5E5E7] dark:border-[#2C2C2E] px-3 py-2 text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] space-y-1">
                          {sec.tips.map((tip, idx) => (
                            <p key={idx}>
                              <strong className="text-[#141414] dark:text-white">Tip:</strong> {tip}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Custom 21 Business Vertical Guides */}
              {(helpQuery.trim() || helpSection === 'verticals') && (
                <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-[#0A0A0A] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#141414] dark:text-white">
                        Custom Guide by Business Type ({BUSINESS_VERTICALS.length} Workspaces)
                      </h4>
                      <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA]">
                        Every business category opens tailored inventory fields, expense tracking, and POS workflows.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextPdf(
                          `Maze Business - ${activeVerticalDoc.title} Guide`,
                          `Version ${APP_VERSION} | Support: ${SUPPORT_EMAIL}`,
                          [
                            {
                              heading: `${activeVerticalDoc.id} — ${activeVerticalDoc.title}`,
                              body: [
                                `Ideal For: ${activeVerticalDoc.idealFor}`,
                                '',
                                'Inventory & Listing Fields:',
                                ...activeVerticalDoc.inventorySetup.map((line) => `• ${line}`),
                                '',
                                `Purchases & Expenses: ${activeVerticalDoc.purchasesAndExpenses}`,
                                '',
                                `Checkout, POS & Daily Operations: ${activeVerticalDoc.posAndOperations}`,
                                '',
                                `KRA eTIMS & Tax Tip: ${activeVerticalDoc.taxAndComplianceTip}`,
                              ].join('\n'),
                            },
                          ],
                          `Maze_Business_${activeVerticalDoc.id.replace(/[^a-z0-9]+/gi, '_')}_Guide.pdf`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#141414] border border-emerald-300 dark:border-emerald-800 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:opacity-85 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download {activeVerticalDoc.id} PDF
                    </button>
                  </div>

                  {!helpQuery.trim() ? (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        {BUSINESS_VERTICALS.map((v) => {
                          const active = v.id === selectedVerticalDoc;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => setSelectedVerticalDoc(v.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#22C55E] text-black'
                                  : 'bg-white dark:bg-[#141414] border border-[#E5E5E7] dark:border-[#2C2C2E] text-[#141414] dark:text-[#E4E4E7] hover:bg-[#F0F0F2] dark:hover:bg-[#1F1F22]'
                              }`}
                            >
                              {v.gridLabel}
                            </button>
                          );
                        })}
                      </div>

                      <div className="rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#141414] p-4 space-y-2.5 text-xs text-[#141414] dark:text-[#E4E4E7]">
                        <div>
                          <p className="text-sm font-bold text-[#141414] dark:text-white">
                            {activeVerticalDoc.id} — {activeVerticalDoc.title}
                          </p>
                          <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] mt-0.5">
                            <strong>Ideal for:</strong> {activeVerticalDoc.idealFor}
                          </p>
                        </div>
                        <div>
                          <p className="font-bold text-[#141414] dark:text-white mb-1">Inventory &amp; Data Fields:</p>
                          <ul className="list-disc pl-5 space-y-1">
                            {activeVerticalDoc.inventorySetup.map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        </div>
                        <p>
                          <strong className="text-[#141414] dark:text-white">Purchases &amp; Expenses:</strong>{' '}
                          {activeVerticalDoc.purchasesAndExpenses}
                        </p>
                        <p>
                          <strong className="text-[#141414] dark:text-white">POS &amp; Operations:</strong>{' '}
                          {activeVerticalDoc.posAndOperations}
                        </p>
                        <p className="rounded-lg bg-[#F0F0F2] dark:bg-black border border-[#E5E5E7] dark:border-[#2C2C2E] px-3 py-2 text-[11px]">
                          <strong>Tax &amp; eTIMS Note:</strong> {activeVerticalDoc.taxAndComplianceTip}
                        </p>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredVerticalDocs.map((doc) => (
                        <div
                          key={doc.id}
                          className="rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#141414] p-3.5 space-y-1.5 text-xs text-[#141414] dark:text-[#E4E4E7]"
                        >
                          <p className="font-bold text-[#141414] dark:text-white">
                            {doc.id} — {doc.title}
                          </p>
                          <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA]">{doc.idealFor}</p>
                          <ul className="list-disc pl-5 space-y-0.5">
                            {doc.inventorySetup.map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                          <p>
                            <strong>Purchases &amp; Expenses:</strong> {doc.purchasesAndExpenses}
                          </p>
                          <p>
                            <strong>POS &amp; Operations:</strong> {doc.posAndOperations}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {helpQuery.trim() &&
                filteredGeneralDocs.length === 0 &&
                filteredVerticalDocs.length === 0 && (
                  <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] bg-[#F0F0F2] dark:bg-[#141414] border border-[#E5E5E7] dark:border-[#2C2C2E] rounded-xl px-4 py-3">
                    No help topic matches &ldquo;{helpQuery.trim()}&rdquo;. Clear the search box or switch sections above.
                  </p>
                )}

              {/* Legal Policies, Setup Summary & EULA */}
              {(helpSection === 'legal' || helpSection === 'setup') && !helpQuery.trim() && (
                <div className="space-y-3">
                  <div className="p-4 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A]">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="text-sm font-bold text-[#141414] dark:text-white">Quick Setup Summary</h4>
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
                        className="text-xs font-semibold text-[#141414] dark:text-white hover:underline"
                      >
                        Download PDF
                      </button>
                    </div>
                    <p className="text-xs text-[#141414] dark:text-[#E4E4E7] whitespace-pre-wrap leading-relaxed">
                      {policies.setup_guide}
                    </p>
                  </div>

                  {helpSection === 'legal' && (
                    <>
                      <div className="p-4 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A]">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <h4 className="text-sm font-bold text-[#141414] dark:text-white">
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
                            className="text-xs font-semibold text-[#141414] dark:text-white hover:underline"
                          >
                            Download PDF
                          </button>
                        </div>
                        <p className="text-xs text-[#141414] dark:text-[#E4E4E7] whitespace-pre-wrap leading-relaxed">
                          {policies.privacy_policy}
                          {'\n\n'}
                          {policies.ad_policy}
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A]">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <h4 className="text-sm font-bold text-[#141414] dark:text-white">Terms of Service &amp; EULA</h4>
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
                            className="text-xs font-semibold text-[#141414] dark:text-white hover:underline"
                          >
                            Download PDF
                          </button>
                        </div>
                        <p className="text-xs text-[#141414] dark:text-[#E4E4E7] whitespace-pre-wrap leading-relaxed">
                          {policies.terms_of_service}
                        </p>
                      </div>
                    </>
                  )}
                </div>
              )}

              <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] text-center">{COPYRIGHT_NOTICE}</p>
            </div>
          )}

          </div>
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
