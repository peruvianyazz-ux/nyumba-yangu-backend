import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BarChart3,
  CheckCircle2,
  Eye,
  FileText,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Megaphone,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Scale,
  Shield,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Upload,
  User,
  UserCheck,
  Wrench,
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
import { ProductThumbnail } from './ProductThumbnail.tsx';
import { RecoveryKeyModal } from './RecoveryKeyModal.tsx';
import {
  APP_VERSION,
  COMPANY_ADDRESS,
  COMPANY_NAME,
  COPYRIGHT_NOTICE,
  defaultPolicies,
  defaultPricingConfig,
  isBuiltinReleasePortalUrl,
  normalizePlatformPricing,
  resolveLiveDownloadUrl,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from '../shared/syncCore.ts';
import {
  isTestAccountUid,
  type TestAccountsStatusResponse,
} from '../shared/testAccounts.ts';
import { validateUsernamePolicy } from '../shared/usernamePolicy.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type ActiveSessionInfo,
  type AdminAccountSummary,
  type AdminOverviewResponse,
  type AdTierId,
  type EncryptedFileMeta,
  type PlatformPricingConfig,
  type Policies,
  type SessionInfo,
  type SponsoredAd,
  type SubscriptionTierId,
  type SyncConflict,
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

  // Admin Console state (strictly zero private household inspection)
  const [adminSubTab, setAdminSubTab] = useState<'overview' | 'accounts' | 'moderation' | 'pricing' | 'policies' | 'system'>('overview');
  const [adminOverview, setAdminOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [adminAds, setAdminAds] = useState<SponsoredAd[]>([]);
  const [announcementDraft, setAnnouncementDraft] = useState('');
  const [announcementBusy, setAnnouncementBusy] = useState(false);

  const [accounts, setAccounts] = useState<AdminAccountSummary[]>([]);
  const [accountsQuery, setAccountsQuery] = useState('');
  const [accountsFilter, setAccountsFilter] = useState<'all' | 'vendor' | 'consumer' | 'admin' | 'suspended' | 'unverified'>('all');
  const [accountsTotal, setAccountsTotal] = useState<number | null>(null);
  const [accountsHasMore, setAccountsHasMore] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [loadingMoreAccounts, setLoadingMoreAccounts] = useState(false);
  const [managingUid, setManagingUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  const [modSection, setModSection] = useState<'ads' | 'listings' | 'prices' | 'events'>('ads');
  const [modReason, setModReason] = useState('');
  const [modBusyId, setModBusyId] = useState<string | null>(null);
  const [newAdTitle, setNewAdTitle] = useState('');
  const [newAdSponsor, setNewAdSponsor] = useState('Maze® Official');
  const [newAdDesc, setNewAdDesc] = useState('');
  const [newAdLink, setNewAdLink] = useState('');
  const [newAdSaving, setNewAdSaving] = useState(false);

  const [policySubTab, setPolicySubTab] = useState<'setup' | 'privacy' | 'terms' | 'ads'>('terms');
  const [policyDraft, setPolicyDraft] = useState<Policies>(policies);
  const [pricingDraft, setPricingDraft] = useState<PlatformPricingConfig>(() =>
    normalizePlatformPricing(policies.pricing, policies.updated)
  );
  const [pricingSaving, setPricingSaving] = useState(false);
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

  const loadAdminOverviewAndAds = async () => {
    if (!session.admin || !session.token) return;
    setLoadingOverview(true);
    try {
      const [ov, adsRes] = await Promise.all([
        api.adminOverview(session.token),
        api.adminListAds(session.token),
      ]);
      setAdminOverview(ov);
      setAdminAds(adsRes.ads || []);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load admin overview',
      });
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setNewUsername(session.username);
      setPolicyDraft(policies);
      setPricingDraft(normalizePlatformPricing(policies.pricing, policies.updated));
      setFeedback(null);
      setShowDeleteConfirm(false);
      setDeletePass('');
      setConfirmDeleteUid(null);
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
        .adminAccounts(session.token, {
          q: accountsQuery.trim() || undefined,
          filter: accountsFilter,
          limit: 100,
          offset: 0,
        })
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
  }, [open, tab, session.admin, session.token, accountsQuery, accountsFilter]);

  useEffect(() => {
    if (open && tab === 'admin' && session.admin) {
      api
        .adminTestAccountsStatus(session.token)
        .then((res) => setTestAccountsStatus(res))
        .catch(() => null);
      void loadAdminOverviewAndAds();
    }
  }, [open, tab, session.admin, session.token]);

  if (!open) return null;

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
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
      await onSavePolicies({ ...policyDraft, policy_revision: defaultPolicies().policy_revision });
      setFeedback({ type: 'ok', text: 'Policies, Terms & EULA published live to all apps.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save policies',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSavePricingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setPricingSaving(true);
    try {
      const res = await api.adminSavePricing(session.token, pricingDraft);
      const nextPricing = normalizePlatformPricing(res.pricing, res.pricing?.updated);
      setPricingDraft(nextPricing);
      setPolicyDraft((prev) => ({ ...prev, pricing: nextPricing }));
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: 'Live platform ad, event boost, and business subscription pricing updated across all apps.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save pricing configuration',
      });
    } finally {
      setPricingSaving(false);
    }
  };

  const handleBroadcastAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = announcementDraft.trim();
    if (!text) return;
    setFeedback(null);
    setAnnouncementBusy(true);
    try {
      await api.sendMessages(
        session.token,
        [{ id: `ann_${Date.now().toString(36)}`, body: text, created: new Date().toISOString() }],
        ANNOUNCEMENTS_THREAD_ID
      );
      setAnnouncementDraft('');
      setFeedback({ type: 'ok', text: 'Official Maze announcement delivered to all users.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not broadcast announcement',
      });
    } finally {
      setAnnouncementBusy(false);
    }
  };

  const handleManageAccount = async (
    uid: string,
    action: 'set_approved' | 'set_role' | 'verify_email' | 'delete_account',
    extra?: { approved?: boolean; role?: 'consumer' | 'vendor'; admin?: boolean }
  ) => {
    setFeedback(null);
    setManagingUid(uid);
    try {
      const res = await api.adminManageAccount(session.token, { uid, action, ...extra });
      setConfirmDeleteUid(null);
      if (action === 'delete_account') {
        setAccounts((prev) => prev.filter((a) => a.uid !== uid));
        setAccountsTotal((t) => (typeof t === 'number' ? Math.max(0, t - 1) : t));
        setFeedback({ type: 'ok', text: 'Account and associated public data deleted permanently.' });
      } else if (res.account) {
        setAccounts((prev) => prev.map((a) => (a.uid === uid ? res.account! : a)));
        setFeedback({
          type: 'ok',
          text:
            action === 'set_approved'
              ? res.account.approved === false
                ? `Suspended @${res.account.username} and dropped active sessions.`
                : `Reactivated @${res.account.username}.`
              : action === 'verify_email'
                ? `Email verified for @${res.account.username}.`
                : `Updated role for @${res.account.username} (${res.account.admin ? 'Admin' : res.account.role}).`,
        });
      }
      await loadAdminOverviewAndAds();
      onDataMutated?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Account governance action failed',
      });
    } finally {
      setManagingUid(null);
    }
  };

  const handleModerateAd = async (id: string, nextAction: 'publish' | 'suspend' | 'delete') => {
    setFeedback(null);
    setModBusyId(id);
    try {
      const res =
        nextAction === 'delete'
          ? await api.adminDeleteAd(session.token, id)
          : await api.adminModerateAd(session.token, id, nextAction === 'publish' ? 'published' : 'suspended');
      setAdminAds(res.ads || []);
      await loadAdminOverviewAndAds();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text:
          nextAction === 'delete'
            ? 'Sponsored ad removed.'
            : nextAction === 'publish'
              ? 'Sponsored ad published live.'
              : 'Sponsored ad suspended.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ad moderation failed',
      });
    } finally {
      setModBusyId(null);
    }
  };

  const handleCreateOfficialAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdTitle.trim() || !newAdDesc.trim()) {
      setFeedback({ type: 'err', text: 'Enter both an ad title and description.' });
      return;
    }
    setFeedback(null);
    setNewAdSaving(true);
    try {
      const res = await api.adminSaveAd(session.token, {
        title: newAdTitle.trim(),
        sponsor: newAdSponsor.trim() || 'Maze® Official',
        shop_name: newAdSponsor.trim() || 'Maze® Official',
        description: newAdDesc.trim(),
        link_url: newAdLink.trim(),
        active: true,
        status: 'published',
      });
      setAdminAds(res.ads || []);
      setNewAdTitle('');
      setNewAdDesc('');
      setNewAdLink('');
      await loadAdminOverviewAndAds();
      onDataMutated?.();
      setFeedback({ type: 'ok', text: 'Official ad published to Market feed.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not publish official ad',
      });
    } finally {
      setNewAdSaving(false);
    }
  };

  const handleModerateContent = async (
    action: 'delete_market_price' | 'delete_vendor_listing' | 'feature_event' | 'delete_event',
    id: string,
    is_featured?: boolean
  ) => {
    setFeedback(null);
    setModBusyId(id);
    try {
      await api.adminModerateContent(session.token, {
        action,
        id,
        reason: modReason.trim() || undefined,
        is_featured,
      });
      await loadAdminOverviewAndAds();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text:
          action === 'feature_event'
            ? is_featured
              ? 'Event highlighted as Featured.'
              : 'Event unfeatured.'
            : 'Public entry moderated and removed.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Content moderation failed',
      });
    } finally {
      setModBusyId(null);
    }
  };

  const handleTestAccountsAction = async (action: 'launch' | 'delete' | 'purge_legacy') => {
    setFeedback(null);
    setTestAccountsBusy(true);
    try {
      const res = await api.adminManageTestAccounts(session.token, action);
      setTestAccountsStatus(res);
      const refreshedAccounts = await api
        .adminAccounts(session.token, {
          q: accountsQuery.trim() || undefined,
          filter: accountsFilter,
          limit: 100,
          offset: 0,
        })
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
      await loadAdminOverviewAndAds();
      setFeedback({
        type: 'ok',
        text:
          action === 'launch'
            ? `Authorized ${res.active_count}/${res.total_count} development test accounts (dev1–dev21, password: "${res.default_password_hint}") across all 21 business verticals.`
            : action === 'delete'
              ? 'Deleted all development test accounts (dev1–dev21) and removed all their public/private test data.'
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
      await loadAdminOverviewAndAds();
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
      <div
        className={`w-full ${
          tab === 'admin' ? 'max-w-4xl' : 'max-w-3xl'
        } bg-white rounded-3xl border border-slate-200 shadow-2xl flex flex-col max-h-[92vh]`}
      >
        {/* Modal Header & Tabs */}
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto min-w-0">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setTab('account');
              }}
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === 'account' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span>
                Settings<span className="hidden sm:inline"> &amp; Account</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setTab('help');
              }}
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === 'help' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Help &amp; Legal</span>
            </button>
            {session.admin && (
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setTab('admin');
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                  tab === 'admin' ? 'bg-[#1F5FCF] text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Admin<span className="hidden sm:inline"> Console</span>
                </span>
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
            <div className="space-y-5">
              {/* Admin Console Sub-Navigation */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {[
                    { id: 'overview' as const, label: 'Overview & Broadcast', icon: BarChart3 },
                    {
                      id: 'accounts' as const,
                      label: `Accounts (${adminOverview?.stats.users_total ?? accountsTotal ?? accounts.length})`,
                      icon: UserCheck,
                    },
                    { id: 'moderation' as const, label: 'Moderation & Ads', icon: Sparkles },
                    { id: 'pricing' as const, label: 'Pricing & Plans', icon: Tag },
                    { id: 'policies' as const, label: 'Policies & EULA', icon: Scale },
                    { id: 'system' as const, label: 'System & Test Lab', icon: Wrench },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = adminSubTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setAdminSubTab(item.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={loadingOverview}
                  onClick={() => void loadAdminOverviewAndAds()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {/* SUB-TAB 1: OVERVIEW & BROADCAST */}
              {adminSubTab === 'overview' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 tabular-nums">
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Registered Accounts
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {adminOverview ? Number(adminOverview.stats.users_total ?? 0).toLocaleString() : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {adminOverview
                          ? `${adminOverview.stats.consumers_count} households · ${adminOverview.stats.vendors_count} vendors`
                          : 'Loading...'}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Account Review Queue
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {adminOverview
                          ? `${adminOverview.stats.suspended_count} / ${adminOverview.stats.unverified_count}`
                          : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Suspended · Unverified email
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Live Marketplace
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {adminOverview
                          ? `${adminOverview.stats.vendor_listings_count} / ${adminOverview.stats.market_prices_count}`
                          : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Vendor SKUs · Community prices
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Local Events
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {adminOverview ? Number(adminOverview.stats.events_count ?? 0).toLocaleString() : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Active &amp; scheduled listings
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Sponsored Ads
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {adminOverview
                          ? `${adminOverview.stats.ads_published_count} / ${adminOverview.stats.ads_total_count}`
                          : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Published live · Total submitted
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Test Lab (dev1–dev20)
                      </p>
                      <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                        {typeof testAccountsStatus?.active_count === 'number'
                          ? `${testAccountsStatus.active_count} / ${testAccountsStatus.total_count ?? 20}`
                          : adminOverview
                            ? `${adminOverview.stats.test_accounts_active ?? 0} / 20`
                            : '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Sandbox vendor accounts
                      </p>
                    </div>
                  </div>

                  {/* Quick Jump Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountsFilter('unverified');
                        setAdminSubTab('accounts');
                      }}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Review Unverified Emails ({adminOverview?.stats.unverified_count ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountsFilter('suspended');
                        setAdminSubTab('accounts');
                      }}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Suspended Accounts ({adminOverview?.stats.suspended_count ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setModSection('ads');
                        setAdminSubTab('moderation');
                      }}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Manage Sponsored Ads ({adminAds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminSubTab('policies')}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Edit Policies &amp; EULA
                    </button>
                  </div>

                  {/* Official Maze Broadcast Composer */}
                  <form
                    onSubmit={handleBroadcastAnnouncement}
                    className="p-4 rounded-xl border border-slate-200 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                          <Megaphone className="w-4 h-4 text-[#1F5FCF]" />
                          Official Maze Broadcast
                        </h4>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Publish a verified system announcement to every Household and Business inbox.
                        </p>
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={announcementDraft}
                      onChange={(e) => setAnnouncementDraft(e.target.value)}
                      maxLength={1200}
                      placeholder="Write a platform update, maintenance window, or new release notice..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-[#1F5FCF]"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400">
                        {announcementDraft.length}/1200 chars · Zero private ledger inspection enforced
                      </span>
                      <button
                        type="submit"
                        disabled={announcementBusy || !announcementDraft.trim()}
                        className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50 min-h-[38px]"
                      >
                        {announcementBusy ? 'Sending...' : 'Send Broadcast'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* SUB-TAB 2: ACCOUNTS DIRECTORY & GOVERNANCE */}
              {adminSubTab === 'accounts' && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-[#F5F7FA] border-b border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">
                          Registered Accounts Governance ({accountsTotal ?? accounts.length})
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Privacy protected: manage verification, roles, and suspension without inspecting private household ledgers.
                        </p>
                      </div>
                      {loadingAccounts && <span className="text-xs text-slate-500">Loading...</span>}
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'vendor', label: 'Vendors' },
                          { id: 'consumer', label: 'Households' },
                          { id: 'admin', label: 'Admins' },
                          { id: 'unverified', label: 'Unverified Email' },
                          { id: 'suspended', label: 'Suspended' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setAccountsFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            accountsFilter === f.id
                              ? 'bg-[#1F5FCF] text-white'
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="search"
                      value={accountsQuery}
                      onChange={(e) => setAccountsQuery(e.target.value)}
                      placeholder="Search by username, email, shop name, or business vertical..."
                      className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#1F5FCF]"
                    />
                  </div>

                  <div className="divide-y divide-slate-100 max-h-[26rem] overflow-y-auto">
                    {accounts.length === 0 && !loadingAccounts && (
                      <div className="px-4 py-8 text-center text-xs text-slate-500">
                        No matching accounts in this filter.
                      </div>
                    )}
                    {accounts.map((acc) => {
                      const isSelf = acc.uid === session.uid;
                      const isSuspended = acc.approved === false;
                      const rowBusy = managingUid === acc.uid;
                      return (
                        <div
                          key={acc.uid}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold text-slate-900 truncate">
                              @{acc.username}{' '}
                              <span className="font-normal text-slate-500">
                                ·{' '}
                                {acc.admin
                                  ? 'Admin'
                                  : acc.role === 'vendor'
                                    ? `Vendor${acc.business_type ? ` (${acc.business_type})` : ''}`
                                    : 'Household'}
                                {acc.shop_name ? ` · ${acc.shop_name}` : ''}
                                {isTestAccountUid(acc.uid) ? ' · Test Account' : ''}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {acc.email || 'No email'} ·{' '}
                              <span className={acc.email_verified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                                {acc.email_verified ? 'Verified' : 'Unverified'}
                              </span>
                              {acc.auth_provider === 'google' ? ' · Google Sign-In' : ''}
                              {isSuspended ? (
                                <span className="text-red-700 font-semibold"> · Suspended</span>
                              ) : null}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {!acc.email_verified && acc.email && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleManageAccount(acc.uid, 'verify_email')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-semibold hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Verify Email
                              </button>
                            )}

                            {!isSelf && !acc.admin && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  void handleManageAccount(acc.uid, 'set_role', {
                                    role: acc.role === 'vendor' ? 'consumer' : 'vendor',
                                    admin: false,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50 disabled:opacity-50"
                              >
                                {acc.role === 'vendor' ? 'Set Household' : 'Set Vendor'}
                              </button>
                            )}

                            {!isSelf && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  void handleManageAccount(acc.uid, 'set_role', {
                                    admin: !acc.admin,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-[#1F5FCF] text-[11px] font-semibold hover:bg-blue-100 disabled:opacity-50"
                              >
                                {acc.admin ? 'Revoke Admin' : 'Make Admin'}
                              </button>
                            )}

                            {!isSelf && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  void handleManageAccount(acc.uid, 'set_approved', {
                                    approved: isSuspended,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50 ${
                                  isSuspended
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                }`}
                              >
                                <Ban className="w-3 h-3" />
                                {isSuspended ? 'Reactivate' : 'Suspend'}
                              </button>
                            )}

                            {!isSelf && !acc.admin && (
                              confirmDeleteUid === acc.uid ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => void handleManageAccount(acc.uid, 'delete_account')}
                                    className="px-2.5 py-1 rounded-lg bg-[#D92B2B] text-white text-[11px] font-semibold hover:bg-red-700 disabled:opacity-50"
                                  >
                                    Confirm Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUid(null)}
                                    className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => setConfirmDeleteUid(acc.uid)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50"
                                  title="Delete account"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}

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
                                filter: accountsFilter,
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
              )}

              {/* SUB-TAB 3: MODERATION & SPONSORED ADS */}
              {adminSubTab === 'moderation' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      {[
                        { id: 'ads' as const, label: `Sponsored Ads (${adminAds.length})` },
                        {
                          id: 'listings' as const,
                          label: `Vendor Listings (${adminOverview?.recent_vendor_listings.length ?? 0})`,
                        },
                        {
                          id: 'prices' as const,
                          label: `Market Prices (${adminOverview?.recent_market_prices.length ?? 0})`,
                        },
                        {
                          id: 'events' as const,
                          label: `Local Events (${adminOverview?.recent_events.length ?? 0})`,
                        },
                      ].map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => setModSection(sec.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                            modSection === sec.id
                              ? 'bg-[#1F5FCF] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {sec.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={modReason}
                      onChange={(e) => setModReason(e.target.value)}
                      placeholder="Optional moderation reason..."
                      className="sm:w-60 min-h-[34px] rounded-xl border border-slate-300 px-3 py-1 text-xs focus:outline-none focus:border-[#1F5FCF]"
                    />
                  </div>

                  {modSection === 'ads' && (
                    <div className="space-y-4">
                      <form
                        onSubmit={handleCreateOfficialAd}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5"
                      >
                        <h4 className="text-xs font-bold text-slate-900">Publish Platform Ad / Campaign</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={newAdTitle}
                            onChange={(e) => setNewAdTitle(e.target.value)}
                            placeholder="Campaign headline *"
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={newAdSponsor}
                            onChange={(e) => setNewAdSponsor(e.target.value)}
                            placeholder="Sponsor / Shop name"
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="url"
                            value={newAdLink}
                            onChange={(e) => setNewAdLink(e.target.value)}
                            placeholder="Optional destination URL"
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={newAdDesc}
                            onChange={(e) => setNewAdDesc(e.target.value)}
                            placeholder="Short campaign summary *"
                            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <button
                            type="submit"
                            disabled={newAdSaving}
                            className="px-4 py-1.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                          >
                            {newAdSaving ? 'Publishing...' : 'Publish Ad'}
                          </button>
                        </div>
                      </form>

                      <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-80 overflow-y-auto">
                        {adminAds.length === 0 ? (
                          <p className="px-4 py-6 text-center text-xs text-slate-500">No sponsored ads found.</p>
                        ) : (
                          adminAds.map((ad) => {
                            const live = ad.status === 'published' && ad.active;
                            const rowBusy = modBusyId === ad.id;
                            return (
                              <div key={ad.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 truncate">
                                    {ad.title}{' '}
                                    <span className="font-normal text-slate-500">
                                      · {ad.shop_name || ad.sponsor} ·{' '}
                                      <span className={live ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                                        {ad.status || (ad.active ? 'published' : 'unpaid')}
                                      </span>
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {ad.description}
                                    {ad.county ? ` · ${ad.town || ''}, ${ad.county}` : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => void handleModerateAd(ad.id, live ? 'suspend' : 'publish')}
                                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50 ${
                                      live
                                        ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                        : 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    }`}
                                  >
                                    {live ? 'Suspend' : 'Publish'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => void handleModerateAd(ad.id, 'delete')}
                                    className="px-2 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {modSection === 'listings' && (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                      {(adminOverview?.recent_vendor_listings || []).length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-slate-500">No live vendor listings.</p>
                      ) : (
                        adminOverview!.recent_vendor_listings.map((lst) => (
                          <div key={lst.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ProductThumbnail
                                title={lst.product}
                                department={lst.business_type || lst.category}
                                imageUrl={lst.image_url}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {lst.product} · Ksh {Number(lst.price ?? 0).toLocaleString()} / {lst.unit}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {lst.shop_name} (@{lst.vendor_username}) · {lst.business_type || lst.category} · {lst.town}, {lst.county}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={modBusyId === lst.id}
                              onClick={() => void handleModerateContent('delete_vendor_listing', lst.id)}
                              className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50 shrink-0"
                            >
                              Unpublish
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {modSection === 'prices' && (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                      {(adminOverview?.recent_market_prices || []).length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-slate-500">No shared community market prices.</p>
                      ) : (
                        adminOverview!.recent_market_prices.map((entry) => (
                          <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ProductThumbnail
                                title={entry.product}
                                imageUrl={entry.image_url}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {entry.product}{entry.brand ? ` (${entry.brand})` : ''} · Ksh {Number(entry.price ?? 0).toLocaleString()} / {entry.qty} {entry.unit}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {entry.store} · Shared by {entry.display_name} · {entry.date}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={modBusyId === entry.id}
                              onClick={() => void handleModerateContent('delete_market_price', entry.id)}
                              className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50 shrink-0"
                            >
                              Remove
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {modSection === 'events' && (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                      {(adminOverview?.recent_events || []).length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-slate-500">No local events listed.</p>
                      ) : (
                        adminOverview!.recent_events.map((evt) => (
                          <div key={evt.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">
                                {evt.title}{' '}
                                <span className="font-normal text-slate-500">
                                  · {evt.event_date} {evt.event_time} · {evt.county}
                                  {evt.is_featured ? ' · Featured' : ''}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {evt.venue} · {evt.organizer_name} (@{evt.owner_username}) ·{' '}
                                {Number(evt.entry_fee_kes ?? 0) > 0 ? `Ksh ${Number(evt.entry_fee_kes ?? 0).toLocaleString()}` : 'Free'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={modBusyId === evt.id}
                                onClick={() => void handleModerateContent('feature_event', evt.id, !evt.is_featured)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50 ${
                                  evt.is_featured
                                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <Star className="w-3 h-3" />
                                {evt.is_featured ? 'Unfeature' : 'Feature'}
                              </button>
                              <button
                                type="button"
                                disabled={modBusyId === evt.id}
                                onClick={() => void handleModerateContent('delete_event', evt.id)}
                                className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 4: POLICIES, TERMS, EULA & RELEASE EDITOR */}
              {adminSubTab === 'policies' && (
                <form
                  onSubmit={handleSavePoliciesSubmit}
                  className="p-4 rounded-xl border border-slate-200 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Release Portal, Privacy Policy, Terms &amp; EULA
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Updates apply across Household &amp; Business apps, login legal links, and PDF downloads.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const fresh = defaultPolicies();
                        setPolicyDraft((prev) => ({
                          ...fresh,
                          latest_android_version: prev.latest_android_version || fresh.latest_android_version,
                          android_download_url: prev.android_download_url || fresh.android_download_url,
                        }));
                        setFeedback({
                          type: 'ok',
                          text: 'Loaded latest default Privacy Policy, Terms & EULA, Advertising Policy & Setup Guide. Click Publish to push live.',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Copy to Latest Defaults
                    </button>
                  </div>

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

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {[
                      { id: 'terms' as const, label: 'Terms of Service & EULA' },
                      { id: 'privacy' as const, label: 'Privacy Policy (DPA 2019)' },
                      { id: 'ads' as const, label: 'Advertising & Verticals Policy' },
                      { id: 'setup' as const, label: 'Setup & Install Guide' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPolicySubTab(p.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                          policySubTab === p.id
                            ? 'bg-[#1F5FCF] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {policySubTab === 'terms' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Terms of Service &amp; End-User License Agreement (EULA)
                      </label>
                      <textarea
                        rows={10}
                        value={policyDraft.terms_of_service}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({ ...s, terms_of_service: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>
                  )}

                  {policySubTab === 'privacy' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Privacy Policy (Kenya Data Protection Act 2019)
                      </label>
                      <textarea
                        rows={10}
                        value={policyDraft.privacy_policy}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({ ...s, privacy_policy: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>
                  )}

                  {policySubTab === 'ads' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Advertising &amp; Marketplace Content Policy
                      </label>
                      <textarea
                        rows={8}
                        value={policyDraft.ad_policy}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({ ...s, ad_policy: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>
                  )}

                  {policySubTab === 'setup' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Setup &amp; Installation Guide
                      </label>
                      <textarea
                        rows={8}
                        value={policyDraft.setup_guide}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({ ...s, setup_guide: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-400">
                      Schema v{policyDraft.policy_revision ?? 2} · Last updated {policyDraft.updated || 'pending'}
                    </span>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50 min-h-[40px]"
                    >
                      {busy ? 'Publishing...' : 'Publish Policies & EULA'}
                    </button>
                  </div>
                </form>
              )}

              {/* SUB-TAB: PRICING, ADS & SUBSCRIPTION PLANS */}
              {adminSubTab === 'pricing' && (
                <form
                  onSubmit={handleSavePricingSubmit}
                  className="p-4 rounded-xl border border-slate-200 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Live Platform Pricing: Ads, Promotions &amp; Subscription Tiers
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Adjust rates, boost durations, and branch/till limits dynamically for M-Pesa STK checkout and merchant plans.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPricingDraft(defaultPricingConfig());
                        setFeedback({
                          type: 'ok',
                          text: 'Loaded default pricing schedule. Click Save Live Pricing to publish.',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Default Rates
                    </button>
                  </div>

                  {/* Sponsored Ad Tiers */}
                  <div className="space-y-2.5">
                    <h5 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Sponsored Ad &amp; Promotion Tiers
                    </h5>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {(['starter', 'growth', 'featured'] as AdTierId[]).map((tierId) => {
                        const tier = pricingDraft.ad_tiers[tierId];
                        return (
                          <div
                            key={tierId}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 uppercase font-mono">
                                {tierId}
                              </span>
                              <span className="text-[11px] font-semibold text-indigo-700">
                                Rank #{tier.priority_rank}
                              </span>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                Display Name
                              </label>
                              <input
                                type="text"
                                value={tier.label}
                                onChange={(e) =>
                                  setPricingDraft((prev) => ({
                                    ...prev,
                                    ad_tiers: {
                                      ...prev.ad_tiers,
                                      [tierId]: { ...tier, label: e.target.value },
                                    },
                                  }))
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Price (KES)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  value={tier.amount_kes}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      ad_tiers: {
                                        ...prev.ad_tiers,
                                        [tierId]: {
                                          ...tier,
                                          amount_kes: Math.max(0, Number(e.target.value) || 0),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Duration (Days)
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={365}
                                  step={1}
                                  value={tier.duration_days}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      ad_tiers: {
                                        ...prev.ad_tiers,
                                        [tierId]: {
                                          ...tier,
                                          duration_days: Math.max(1, Number(e.target.value) || 1),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Featured Event Boost */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                    <h5 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Featured Community Event Boost
                    </h5>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          Event Boost Fee (KES)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={pricingDraft.event_boost_kes}
                          onChange={(e) =>
                            setPricingDraft((prev) => ({
                              ...prev,
                              event_boost_kes: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          Boost Duration (Days)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          step={1}
                          value={pricingDraft.event_boost_days}
                          onChange={(e) =>
                            setPricingDraft((prev) => ({
                              ...prev,
                              event_boost_days: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Business POS Subscription Tiers */}
                  <div className="space-y-2.5">
                    <h5 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Business POS Subscription Tiers (Offline License Allowances)
                    </h5>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {(['starter', 'growth', 'enterprise'] as SubscriptionTierId[]).map((subId) => {
                        const sub = pricingDraft.subscription_tiers[subId];
                        return (
                          <div
                            key={subId}
                            className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-900 uppercase font-mono">
                                {subId}
                              </span>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                Plan Name
                              </label>
                              <input
                                type="text"
                                value={sub.label}
                                onChange={(e) =>
                                  setPricingDraft((prev) => ({
                                    ...prev,
                                    subscription_tiers: {
                                      ...prev.subscription_tiers,
                                      [subId]: { ...sub, label: e.target.value },
                                    },
                                  }))
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Monthly (KES)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  value={sub.monthly_kes}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          monthly_kes: Math.max(0, Number(e.target.value) || 0),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Annual (KES)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  value={sub.annual_kes}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          annual_kes: Math.max(0, Number(e.target.value) || 0),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Max Tills
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={sub.max_tills}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          max_tills: Math.max(1, Number(e.target.value) || 1),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Max Branches
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={sub.max_branches}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          max_branches: Math.max(1, Number(e.target.value) || 1),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Max SKUs
                                </label>
                                <input
                                  type="number"
                                  min={50}
                                  step={50}
                                  value={sub.max_skus}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          max_skus: Math.max(50, Number(e.target.value) || 50),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                  Trial (Days)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={90}
                                  step={1}
                                  value={sub.trial_days}
                                  onChange={(e) =>
                                    setPricingDraft((prev) => ({
                                      ...prev,
                                      subscription_tiers: {
                                        ...prev.subscription_tiers,
                                        [subId]: {
                                          ...sub,
                                          trial_days: Math.max(0, Number(e.target.value) || 0),
                                        },
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-[11px] font-mono text-slate-400">
                      Updated {pricingDraft.updated || policies.updated || 'pending'}
                      {pricingDraft.updated_by ? ` by @${pricingDraft.updated_by}` : ''}
                    </span>
                    <button
                      type="submit"
                      disabled={pricingSaving}
                      className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50 min-h-[40px]"
                    >
                      {pricingSaving ? 'Saving...' : 'Save Live Platform Pricing'}
                    </button>
                  </div>
                </form>
              )}

              {/* SUB-TAB 5: SYSTEM, TEST ACCOUNTS & LEGACY MIGRATION */}
              {adminSubTab === 'system' && (
                <div className="space-y-5">
                  <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">
                          Development Test Accounts (dev1–dev21)
                        </h4>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Authorize 21 test accounts (usernames{' '}
                          <span className="font-mono font-semibold text-slate-800">dev1</span>–
                          <span className="font-mono font-semibold text-slate-800">dev21</span>, default password{' '}
                          <span className="font-mono font-semibold text-slate-800">
                            {testAccountsStatus?.default_password_hint || 'development'}
                          </span>
                          ) across all 21 business verticals, listings, events, ads &amp; community prices. Delete anytime to wipe all test data.
                        </p>
                      </div>
                      <span className="text-xs font-mono font-bold text-indigo-800 shrink-0">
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
                            ? 'Relaunch / Sync dev1–dev21'
                            : 'Authorize & Launch dev1–dev21'}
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
                          {showTestAccountsList ? 'Hide Roster' : 'View dev1–dev21 Roster'}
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
                                {acc.ads_count}A · {acc.active ? 'Active' : 'Removed'}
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
                        Import accounts, household ledgers, market prices, and ads from an existing Upstash Redis REST store.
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
