import { MazeSelect } from './MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PasswordInput } from './ui/PasswordInput.tsx';
import { BrandRequestsPanel } from './taxonomy/BrandRequestsPanel.tsx';
import { StandardCategoriesPanel } from './taxonomy/StandardCategoriesPanel.tsx';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BarChart3,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  FileSpreadsheet,
  KeyRound,
  Landmark,
  Layers,
  Link2,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Sparkles,
  Search,
  Settings,
  Shield,
  Sliders,
  Star,
  Tag,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { SearchWidget } from './ui/SearchWidget.tsx';
import { downloadTextPdf } from '../lib/pdfGenerator.ts';
import { AdminSaasErpPanel } from './AdminSaasErpPanel.tsx';
import { IotaAdminSection } from './admin/IotaAdminSection.tsx';
import { AdminFailedJobsPanel } from './jobs/AdminFailedJobsPanel.tsx';
import { AdminEtimsRejectionsPanel } from './etims/AdminEtimsRejectionsPanel.tsx';
import { ComplianceDashboardConsole } from './compliance/ComplianceDashboardConsole.tsx';
import { AnalyticsConsole } from './analytics/AnalyticsConsole.tsx';
import { TenantStoragePanel } from './storage/TenantStoragePanel.tsx';
import { CanonicalCatalogModerationPanel } from './canonicalCatalog/CanonicalCatalogModerationPanel.tsx';
import { PartnerAffiliateConsole } from './partnerAffiliate/PartnerAffiliateConsole.tsx';
import { ProductThumbnail } from './ProductThumbnail.tsx';
import {
  SUBSCRIPTION_TIER_ORDER,
  defaultPolicies,
  defaultPricingConfig,
  normalizePlatformPricing,
} from '../shared/syncCore.ts';
import { isTestAccountUid, type TestAccountsStatusResponse } from '../shared/testAccounts.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type AdTierId,
  type AdminAccountSummary,
  type AdminDeepSummaryResponse,
  type AdminOverviewResponse,
  type AdminVendorDirectoryRow,
  type BusinessSubscriptionPayment,
  type DarajaEnv,
  type DarajaShortcodeType,
  type PlatformPricingConfig,
  type PlatformStkProfile,
  type Policies,
  type SessionInfo,
  type SponsoredAd,
  type SubscriptionPaymentMethod,
  type SubscriptionTierId,
} from '../shared/types.ts';

export type AdminConsoleSection =
  | 'summary'
  | 'iota'
  | 'saas_erp'
  | 'payments'
  | 'plans'
  | 'stk'
  | 'vendors'
  | 'accounts'
  | 'moderation'
  | 'jobs'
  | 'etims_rejections'
  | 'compliance_rules'
  | 'analytics'
  | 'partners'
  | 'policies';

interface AdminFullConsoleProps {
  session: SessionInfo;
  policies: Policies;
  onClose: () => void;
  onSwitchTab: (tab: 'account' | 'help') => void;
  onSavePolicies: (next: Partial<Policies>) => Promise<void>;
  onPricingSaved?: (nextPricing: PlatformPricingConfig) => void;
  onDataMutated?: () => void;
}

const METHOD_LABELS: Record<string, string> = {
  mpesa_stk: 'M-Pesa Express STK',
  cash: 'Cash (In-Person)',
  mpesa_manual: 'M-Pesa Till / Paybill',
  bank_transfer: 'Bank Transfer / EFT',
  card: 'Card / PDQ',
};

const TIER_BADGE_CLASSES: Record<SubscriptionTierId, string> = {
  free: 'bg-slate-100 text-slate-700 border-slate-200',
  starter: 'bg-sky-50 text-sky-800 border-sky-200',
  growth: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  business: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  enterprise: 'bg-amber-50 text-amber-900 border-amber-300',
};

function escapeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  // Guard against spreadsheet formula injection (=, +, -, @) while quoting safely
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function fmtLimit(val: number | null | undefined, zeroLabel = '0'): string {
  if (val === null || val === undefined) return 'Unlimited';
  if (val === 0) return zeroLabel;
  return Number(val).toLocaleString();
}

export const AdminFullConsole: React.FC<AdminFullConsoleProps> = ({
  session,
  policies,
  onClose,
  onSwitchTab,
  onSavePolicies,
  onPricingSaved,
  onDataMutated,
}) => {
  const [section, setSection] = useState<AdminConsoleSection>('summary');
  const [isHeaderCompact, setIsHeaderCompact] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Core executive datasets
  const [deepSummary, setDeepSummary] = useState<AdminDeepSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [adminOverview, setAdminOverview] = useState<AdminOverviewResponse | null>(null);
  const [adminAds, setAdminAds] = useState<SponsoredAd[]>([]);
  const [stkProfiles, setStkProfiles] = useState<PlatformStkProfile[]>([]);
  const [testAccountsStatus, setTestAccountsStatus] = useState<TestAccountsStatusResponse | null>(null);
  const [complianceTargetUid, setComplianceTargetUid] = useState<string>(session.uid);
  const [analyticsTargetUid, setAnalyticsTargetUid] = useState<string>('*');
  const [partnerTargetUid, setPartnerTargetUid] = useState<string>(session.uid);

  // Payments & cash approval filters / direct recording
  const [payStatusFilter, setPayStatusFilter] = useState<'pending' | 'paid' | 'failed' | 'cancelled' | 'all'>('pending');
  const [payMethodFilter, setPayMethodFilter] = useState<'all' | SubscriptionPaymentMethod>('all');
  const [payQuery, setPayQuery] = useState('');
  const [resolveBusyId, setResolveBusyId] = useState<string | null>(null);
  const [resolveRefs, setResolveRefs] = useState<Record<string, string>>({});
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  const [directUid, setDirectUid] = useState('');
  const [directBizQuery, setDirectBizQuery] = useState('');
  const [directBizDropdownOpen, setDirectBizDropdownOpen] = useState(false);
  const directBizPickerRef = useRef<HTMLDivElement | null>(null);
  const [directTier, setDirectTier] = useState<SubscriptionTierId>('starter');
  const [directBilling, setDirectBilling] = useState<'monthly' | 'annual'>('monthly');
  const [directMethod, setDirectMethod] = useState<SubscriptionPaymentMethod>('cash');
  const [directCustomAmount, setDirectCustomAmount] = useState('');
  const [directRef, setDirectRef] = useState('');
  const [directNotes, setDirectNotes] = useState('');
  const [directBusy, setDirectBusy] = useState(false);

  // Pricing & 21 Vertical SKU Limits editor
  const [pricingDraft, setPricingDraft] = useState<PlatformPricingConfig>(() =>
    normalizePlatformPricing(policies.pricing, policies.updated)
  );
  const [pricingSaving, setPricingSaving] = useState(false);

  // Multi-purpose STK Vault editor
  const [stkDrafts, setStkDrafts] = useState<
    Record<
      string,
      {
        label: string;
        description: string;
        enabled: boolean;
        env: DarajaEnv;
        shortcode_type: DarajaShortcodeType;
        shortcode: string;
        store_shortcode: string;
        account_reference_prefix: string;
        callback_url: string;
        consumer_key: string;
        consumer_secret: string;
        passkey: string;
      }
    >
  >({});
  const [stkSavingPurpose, setStkSavingPurpose] = useState<string | null>(null);
  const [newStkPurpose, setNewStkPurpose] = useState('');
  const [newStkLabel, setNewStkLabel] = useState('');
  const [newStkDesc, setNewStkDesc] = useState('');
  const [newStkPrefix, setNewStkPrefix] = useState('');

  // Vendors directory & overrides
  const [vendorQuery, setVendorQuery] = useState('');
  const [vendorCohortFilter, setVendorCohortFilter] = useState<
    'all' | 'founding' | 'near_cap' | 'trial' | 'grace' | 'downgraded' | 'paid' | 'comped' | 'exempt' | 'free'
  >('all');
  const [vendorVerticalFilter, setVendorVerticalFilter] = useState('all');
  const [editingOverrideUid, setEditingOverrideUid] = useState<string | null>(null);
  const [overrideTier, setOverrideTier] = useState<SubscriptionTierId | 'none'>('none');
  const [overrideExpires, setOverrideExpires] = useState('');
  const [overrideLifetimeFounding, setOverrideLifetimeFounding] = useState(false);
  const [overrideDiscount, setOverrideDiscount] = useState('0');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [etimsOverrideExpires, setEtimsOverrideExpires] = useState('');
  const [etimsOverrideReason, setEtimsOverrideReason] = useState('');
  const [etimsOverrideBusy, setEtimsOverrideBusy] = useState(false);

  // Accounts & Broadcast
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

  // Moderation & Ads
  const [modSection, setModSection] = useState<'ads' | 'listings' | 'prices' | 'events' | 'canonical_catalog'>('ads');
  const [modReason, setModReason] = useState('');
  const [modBusyId, setModBusyId] = useState<string | null>(null);
  const [newAdTitle, setNewAdTitle] = useState('');
  const [newAdSponsor, setNewAdSponsor] = useState('Maze® Official');
  const [newAdDesc, setNewAdDesc] = useState('');
  const [newAdLink, setNewAdLink] = useState('');
  const [newAdSaving, setNewAdSaving] = useState(false);

  // Policies & Test Lab
  const [policySubTab, setPolicySubTab] = useState<'terms' | 'privacy' | 'ads' | 'setup'>('terms');
  const [policyDraft, setPolicyDraft] = useState<Policies>(policies);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [testAccountsBusy, setTestAccountsBusy] = useState(false);
  const [showTestAccountsList, setShowTestAccountsList] = useState(false);
  const [legacyUrl, setLegacyUrl] = useState('');
  const [legacyToken, setLegacyToken] = useState('');
  const [legacyBusy, setLegacyBusy] = useState(false);

  useEffect(() => {
    setPolicyDraft(policies);
    setPricingDraft(normalizePlatformPricing(policies.pricing, policies.updated));
  }, [policies]);

  const hydrateStkDrafts = useCallback((profiles: PlatformStkProfile[]) => {
    setStkProfiles(profiles);
    setStkDrafts((prev) => {
      const next: typeof prev = {};
      for (const p of profiles) {
        const existing = prev[p.purpose];
        next[p.purpose] = {
          label: p.label,
          description: p.description || '',
          enabled: p.enabled,
          env: p.env,
          shortcode_type: p.shortcode_type,
          shortcode: p.shortcode || '',
          store_shortcode: p.store_shortcode || '',
          account_reference_prefix: p.account_reference_prefix || '',
          callback_url: p.callback_url || '',
          consumer_key: existing?.consumer_key || '',
          consumer_secret: existing?.consumer_secret || '',
          passkey: existing?.passkey || '',
        };
      }
      return next;
    });
  }, []);

  const loadAllConsoleData = useCallback(async () => {
    if (!session.admin || !session.token) return;
    setLoadingSummary(true);
    try {
      const [sumRes, ovRes, adsRes, stkRes, testRes] = await Promise.all([
        api.adminDeepSummary(session.token),
        api.adminOverview(session.token),
        api.adminListAds(session.token),
        api.adminGetPlatformStkProfiles(session.token),
        api.adminTestAccountsStatus(session.token).catch(() => null),
      ]);
      setDeepSummary(sumRes);
      if (sumRes.pricing) {
        setPricingDraft(normalizePlatformPricing(sumRes.pricing, sumRes.pricing.updated));
      }
      setAdminOverview(ovRes);
      setAdminAds(adsRes.ads || []);
      hydrateStkDrafts(stkRes.profiles || []);
      if (testRes) setTestAccountsStatus(testRes);
      if (!directUid && sumRes.vendors.length > 0) {
        const firstNonExempt = sumRes.vendors.find((v) => !v.exempt) || sumRes.vendors[0];
        if (firstNonExempt) setDirectUid(firstNonExempt.uid);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load executive console data',
      });
    } finally {
      setLoadingSummary(false);
    }
  }, [session.admin, session.token, hydrateStkDrafts, directUid]);

  useEffect(() => {
    void loadAllConsoleData();
  }, [loadAllConsoleData]);

  useEffect(() => {
    if (!session.admin || !session.token) return;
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
        .catch(() => null)
        .finally(() => {
          if (!cancelled) setLoadingAccounts(false);
        });
    }, accountsQuery ? 200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session.admin, session.token, accountsQuery, accountsFilter]);

  const filteredPayments = useMemo(() => {
    const list = deepSummary?.subscription_payments || [];
    const q = payQuery.trim().toLowerCase();
    return list.filter((p) => {
      if (payStatusFilter !== 'all' && p.status !== payStatusFilter) return false;
      if (payMethodFilter !== 'all' && p.method !== payMethodFilter) return false;
      if (q) {
        const hay = `${p.shop_name || ''} ${p.username || ''} ${p.tier} ${p.method} ${p.reference || ''} ${p.mpesa_receipt || ''} ${p.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deepSummary?.subscription_payments, payStatusFilter, payMethodFilter, payQuery]);

  const filteredVendors = useMemo(() => {
    const list = deepSummary?.vendors || [];
    const q = vendorQuery.trim().toLowerCase();
    return list.filter((v) => {
      if (vendorCohortFilter === 'founding' && !(v.discount_pct > 0 || Boolean(v.override?.lifetime_founding))) return false;
      if (vendorCohortFilter === 'near_cap' && !v.near_sku_cap) return false;
      if (vendorCohortFilter === 'trial' && !v.on_growth_trial) return false;
      if (vendorCohortFilter === 'grace' && v.downgrade_stage !== 'grace_period') return false;
      if (vendorCohortFilter === 'downgraded' && v.downgrade_stage !== 'downgraded') return false;
      if (vendorCohortFilter === 'paid' && (!v.is_paid_active || v.exempt)) return false;
      if (vendorCohortFilter === 'comped' && !v.comped) return false;
      if (vendorCohortFilter === 'exempt' && !v.exempt) return false;
      if (vendorCohortFilter === 'free' && (v.effective_tier !== 'free' || v.exempt)) return false;
      if (vendorVerticalFilter !== 'all' && v.business_type !== vendorVerticalFilter) return false;
      if (q) {
        const hay = `${v.shop_name} ${v.username} ${v.business_type} ${v.county || ''} ${v.town || ''} ${v.uid}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deepSummary?.vendors, vendorCohortFilter, vendorVerticalFilter, vendorQuery]);

  const directSelectedVendor = useMemo(
    () => (deepSummary?.vendors || []).find((v) => v.uid === directUid) || null,
    [deepSummary?.vendors, directUid]
  );

  const directFilteredVendors = useMemo(() => {
    const list = deepSummary?.vendors || [];
    const q = directBizQuery.trim().toLowerCase();
    if (!q) return list.slice(0, 60);
    return list
      .filter((v) => {
        const hay = `${v.shop_name} ${v.username} ${v.business_type} ${v.county || ''} ${v.town || ''} ${v.uid}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [deepSummary?.vendors, directBizQuery]);

  useEffect(() => {
    if (!directBizDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (directBizPickerRef.current && !directBizPickerRef.current.contains(e.target as Node)) {
        setDirectBizDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [directBizDropdownOpen]);

  const directExpectedAmount = useMemo(() => {
    const spec = pricingDraft.subscription_tiers[directTier];
    const base = directBilling === 'annual' ? spec.annual_kes : spec.monthly_kes;
    const discPct = directSelectedVendor?.discount_pct || 0;
    const finalAmt = Math.max(0, Math.round(base - (base * discPct) / 100));
    return { base, discPct, finalAmt };
  }, [pricingDraft, directTier, directBilling, directSelectedVendor]);

  // Handlers
  const handleResolvePayment = async (
    p: BusinessSubscriptionPayment,
    action: 'mark_paid' | 'reject'
  ) => {
    setFeedback(null);
    const refVal = (resolveRefs[p.id] ?? p.reference ?? '').trim();
    const noteVal = (resolveNotes[p.id] ?? '').trim();
    if (action === 'mark_paid') {
      if (!refVal) {
        setFeedback({ type: 'err', text: 'Enter a Receipt / Payment Reference before marking as paid.' });
        return;
      }
      if (!noteVal) {
        setFeedback({ type: 'err', text: 'Enter an Admin Reason / Collector Note before marking as paid.' });
        return;
      }
    }
    setResolveBusyId(p.id);
    try {
      await api.adminResolveSubscriptionPayment(session.token, {
        action,
        payment_id: p.id,
        reference: refVal || undefined,
        notes: noteVal || undefined,
        reason: noteVal || undefined,
      });
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text:
          action === 'mark_paid'
            ? `Marked KES ${Number(p.amount_kes).toLocaleString()} (${p.shop_name || `@${p.username}`}) as PAID and activated ${p.tier.toUpperCase()} plan.`
            : `Marked invoice ${p.id} as rejected / cancelled.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update subscription payment',
      });
    } finally {
      setResolveBusyId(null);
    }
  };

  const handleRecordDirectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directUid) {
      setFeedback({ type: 'err', text: 'Select a business account first.' });
      return;
    }
    if (!directRef.trim()) {
      setFeedback({ type: 'err', text: 'Enter a Cash receipt #, M-Pesa code, or Bank reference.' });
      return;
    }
    if (!directNotes.trim()) {
      setFeedback({ type: 'err', text: 'Enter an Admin Reason / Collector Note for the audit log.' });
      return;
    }
    setFeedback(null);
    setDirectBusy(true);
    try {
      const customAmtNum = directCustomAmount.trim() ? Number(directCustomAmount.trim()) : undefined;
      const res = await api.adminResolveSubscriptionPayment(session.token, {
        action: 'record_direct',
        uid: directUid,
        tier: directTier,
        billing: directBilling,
        method: directMethod,
        amount_kes: Number.isFinite(customAmtNum) && customAmtNum !== undefined && customAmtNum >= 0 ? Math.round(customAmtNum) : undefined,
        reference: directRef.trim(),
        notes: directNotes.trim(),
        reason: directNotes.trim(),
      });
      setDirectCustomAmount('');
      setDirectRef('');
      setDirectNotes('');
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: `Recorded ${METHOD_LABELS[directMethod] || directMethod} payment of KES ${Number(res.payment.amount_kes).toLocaleString()} and activated ${directTier.toUpperCase()} tier.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to record direct payment',
      });
    } finally {
      setDirectBusy(false);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setPricingSaving(true);
    try {
      const res = await api.adminSavePricing(session.token, pricingDraft);
      const nextPricing = normalizePlatformPricing(res.pricing, res.pricing?.updated);
      setPricingDraft(nextPricing);
      setPolicyDraft((prev) => ({ ...prev, pricing: nextPricing }));
      onPricingSaved?.(nextPricing);
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: 'Saved live 5-tier subscription matrix, 21 vertical Free SKU caps, Ad tiers, and Event Boost rates across all platforms.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save dynamic pricing policy',
      });
    } finally {
      setPricingSaving(false);
    }
  };

  const handleSaveStkProfile = async (purpose: string, clearCredentials = false) => {
    const draft = stkDrafts[purpose];
    if (!draft) return;
    setFeedback(null);
    setStkSavingPurpose(purpose);
    try {
      const res = await api.adminSavePlatformStkProfile(session.token, {
        purpose,
        label: draft.label.trim() || purpose,
        description: draft.description.trim(),
        enabled: draft.enabled,
        env: draft.env,
        shortcode_type: draft.shortcode_type,
        shortcode: draft.shortcode.trim(),
        store_shortcode: draft.store_shortcode.trim(),
        account_reference_prefix: draft.account_reference_prefix.trim(),
        callback_url: draft.callback_url.trim() || undefined,
        ...(draft.consumer_key.trim() ? { consumer_key: draft.consumer_key.trim() } : {}),
        ...(draft.consumer_secret.trim() ? { consumer_secret: draft.consumer_secret.trim() } : {}),
        ...(draft.passkey.trim() ? { passkey: draft.passkey.trim() } : {}),
        ...(clearCredentials ? { clear_credentials: true } : {}),
      });
      hydrateStkDrafts(res.profiles || []);
      setStkDrafts((prev) => ({
        ...prev,
        [purpose]: {
          ...prev[purpose],
          consumer_key: '',
          consumer_secret: '',
          passkey: '',
        },
      }));
      setFeedback({
        type: 'ok',
        text: clearCredentials
          ? `Cleared stored Daraja keys for "${purpose}" (now falls back to server env if configured).`
          : `Saved encrypted Daraja STK profile for "${purpose}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : `Failed to save STK profile "${purpose}"`,
      });
    } finally {
      setStkSavingPurpose(null);
    }
  };

  const handleCreateCustomStkPurpose = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newStkPurpose
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!key) {
      setFeedback({ type: 'err', text: 'Enter a valid purpose slug (e.g. wholesale_deposits).' });
      return;
    }
    setFeedback(null);
    setStkSavingPurpose(key);
    try {
      const res = await api.adminSavePlatformStkProfile(session.token, {
        purpose: key,
        label: newStkLabel.trim() || key,
        description: newStkDesc.trim() || `Custom M-Pesa STK profile for ${key}`,
        account_reference_prefix: newStkPrefix.trim() || `MAZE-${key.slice(0, 6).toUpperCase()}`,
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'paybill',
      });
      hydrateStkDrafts(res.profiles || []);
      setNewStkPurpose('');
      setNewStkLabel('');
      setNewStkDesc('');
      setNewStkPrefix('');
      setFeedback({ type: 'ok', text: `Created STK profile "${key}". Add Daraja credentials below when ready.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create custom STK profile',
      });
    } finally {
      setStkSavingPurpose(null);
    }
  };

  const handleDeleteCustomStkProfile = async (purpose: string) => {
    setFeedback(null);
    setStkSavingPurpose(purpose);
    try {
      const res = await api.adminDeletePlatformStkProfile(session.token, purpose);
      hydrateStkDrafts(res.profiles || []);
      setFeedback({ type: 'ok', text: `Deleted custom STK profile "${purpose}".` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete custom STK profile',
      });
    } finally {
      setStkSavingPurpose(null);
    }
  };

  const handleImportWaiver = async (uid: string, waived: boolean) => {
    setFeedback(null);
    try {
      await api.adminSetImportWaiver(session.token, uid, waived);
      await loadAllConsoleData();
      setFeedback({ type: 'ok', text: waived ? 'Daily upload limit lifted.' : 'Daily upload limit restored.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not change the upload limit.' });
    }
  };

  const openVendorOverrideEditor = (v: AdminVendorDirectoryRow) => {
    setEditingOverrideUid(v.uid);
    setOverrideTier(v.override?.comp_free_tier || 'none');
    setOverrideExpires(v.override?.expires_at ? String(v.override.expires_at).slice(0, 10) : '');
    setOverrideLifetimeFounding(Boolean(v.override?.lifetime_founding));
    setOverrideDiscount(String(v.override?.discount_pct ?? v.discount_pct ?? 0));
    setOverrideReason(v.override?.reason || '');
    setEtimsOverrideExpires(v.etims_expires_at ? String(v.etims_expires_at).slice(0, 10) : '');
    setEtimsOverrideReason(v.etims_override_reason || '');
  };

  const handleSaveVendorOverride = async (uid: string, clear = false) => {
    setFeedback(null);
    if (!clear) {
      const hasExpiry = Boolean(overrideExpires.trim());
      if (!overrideLifetimeFounding && !hasExpiry) {
        setFeedback({
          type: 'err',
          text: 'Overrides require a future Expiry Date or the Lifetime Founding Member checkbox.',
        });
        return;
      }
      if (!overrideLifetimeFounding && hasExpiry) {
        const expMs = Date.parse(`${overrideExpires.trim()}T23:59:59.999Z`);
        if (!Number.isFinite(expMs) || expMs <= Date.now()) {
          setFeedback({
            type: 'err',
            text: 'Comp Expiry Date must be in the future (or mark Lifetime Founding Member).',
          });
          return;
        }
      }
      if (!overrideReason.trim()) {
        setFeedback({
          type: 'err',
          text: 'Enter a Reason / Program Note for the override audit log.',
        });
        return;
      }
    }
    setOverrideBusy(true);
    try {
      const discNum = Math.max(0, Math.min(100, Math.round(Number(overrideDiscount || 0))));
      await api.adminSetVendorOverride(session.token, {
        uid,
        clear,
        comp_free_tier: clear ? 'none' : overrideTier,
        expires_at:
          clear || overrideLifetimeFounding
            ? null
            : overrideExpires.trim()
              ? `${overrideExpires.trim()}T23:59:59.999Z`
              : null,
        lifetime_founding: clear ? false : overrideLifetimeFounding,
        discount_pct: clear ? 0 : Number.isFinite(discNum) ? discNum : 0,
        reason: clear ? '' : overrideReason.trim(),
      });
      setEditingOverrideUid(null);
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: clear ? 'Cleared promotional / founding business override.' : 'Updated promotional comp / founding discount override.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save business override',
      });
    } finally {
      setOverrideBusy(false);
    }
  };

  const handleSaveVendorEtimsOverride = async (uid: string, etimsEnabled: boolean) => {
    setFeedback(null);
    if (etimsEnabled) {
      const expStr = etimsOverrideExpires.trim();
      if (expStr) {
        const expMs = Date.parse(`${expStr}T23:59:59.999Z`);
        if (!Number.isFinite(expMs) || expMs <= Date.now()) {
          setFeedback({
            type: 'err',
            text: 'eTIMS override expiry date must be in the future (or leave blank for open grant).',
          });
          return;
        }
      }
      if (!etimsOverrideReason.trim()) {
        setFeedback({
          type: 'err',
          text: 'Enter an audit reason before granting KRA eTIMS access.',
        });
        return;
      }
    }
    setEtimsOverrideBusy(true);
    try {
      await api.adminSetVendorEtimsOverride(session.token, {
        uid,
        etims_enabled: etimsEnabled,
        expires_at: etimsEnabled && etimsOverrideExpires.trim()
          ? `${etimsOverrideExpires.trim()}T23:59:59.999Z`
          : null,
        reason: etimsEnabled ? etimsOverrideReason.trim() : (etimsOverrideReason.trim() || 'Admin revoked eTIMS override'),
      });
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: etimsEnabled
          ? 'Granted / updated KRA eTIMS add-on override for business.'
          : 'Revoked Admin KRA eTIMS override for business.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update KRA eTIMS override',
      });
    } finally {
      setEtimsOverrideBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (!deepSummary) return;
    const lines: string[] = [];
    lines.push(['MAZE EXECUTIVE SUMMARY EXPORT', deepSummary.generated_at].map(escapeCsvCell).join(','));
    lines.push(
      [
        'Metric',
        'Value (KES / Count)',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    lines.push(['Total Platform Collected (KES)', deepSummary.revenue.total_platform_collected_kes].map(escapeCsvCell).join(','));
    lines.push(['Subscriptions Collected (KES)', deepSummary.revenue.subscriptions_collected_kes].map(escapeCsvCell).join(','));
    lines.push(['Subscriptions Pending (KES)', deepSummary.revenue.subscriptions_pending_kes].map(escapeCsvCell).join(','));
    lines.push(['Ads Revenue Collected (KES)', deepSummary.revenue.ads_collected_kes].map(escapeCsvCell).join(','));
    lines.push(['Event Boosts Revenue Collected (KES)', deepSummary.revenue.events_collected_kes].map(escapeCsvCell).join(','));
    lines.push(['Estimated MRR (KES)', deepSummary.revenue.mrr_estimate_kes].map(escapeCsvCell).join(','));
    lines.push(['Estimated ARR (KES)', deepSummary.revenue.arr_estimate_kes].map(escapeCsvCell).join(','));
    lines.push(['Discounts Granted (KES)', deepSummary.revenue.discount_granted_kes].map(escapeCsvCell).join(','));
    lines.push(['Total Businesses', deepSummary.cohorts.total_businesses].map(escapeCsvCell).join(','));
    lines.push(['Paying Businesses', deepSummary.cohorts.paid_businesses].map(escapeCsvCell).join(','));
    lines.push(['30-Day Growth Trial', deepSummary.cohorts.trial_businesses].map(escapeCsvCell).join(','));
    lines.push(['Grace Period', deepSummary.cohorts.grace_businesses].map(escapeCsvCell).join(','));
    lines.push(['Downgraded to Free', deepSummary.cohorts.downgraded_businesses].map(escapeCsvCell).join(','));
    lines.push(['Comped Businesses', deepSummary.cohorts.comped_businesses].map(escapeCsvCell).join(','));
    lines.push(['Near-Cap Businesses', deepSummary.cohorts.near_cap_businesses].map(escapeCsvCell).join(','));
    lines.push(['Failed STK Attempts', (deepSummary.failed_stk_logs || []).length].map(escapeCsvCell).join(','));
    lines.push('');
    lines.push(
      ['Payment ID', 'Purpose', 'Shop Name', 'Username', 'Tier', 'Billing', 'Method', 'Status', 'Base KES', 'Discount %', 'Final KES', 'Reference', 'M-Pesa Receipt', 'Created', 'Paid At']
        .map(escapeCsvCell)
        .join(',')
    );
    for (const p of deepSummary.subscription_payments) {
      lines.push(
        [
          p.id,
          p.payment_purpose || 'SUBSCRIPTION',
          p.shop_name || '',
          p.username || '',
          p.tier,
          p.billing,
          p.method,
          p.status,
          p.base_amount_kes,
          p.discount_pct,
          p.amount_kes,
          p.reference || '',
          p.mpesa_receipt || '',
          p.created_at,
          p.paid_at || '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Maze_Executive_Summary_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = () => {
    if (!deepSummary) return;
    const rev = deepSummary.revenue;
    const coh = deepSummary.cohorts;
    downloadTextPdf(
      'Maze® Executive Platform Revenue & Operations Report',
      `Generated ${new Date(deepSummary.generated_at).toLocaleString()} · Admin @${session.username}`,
      [
        {
          heading: '1. Platform Revenue & P&L',
          body: [
            `Total Platform Collected: KES ${rev.total_platform_collected_kes.toLocaleString()}`,
            `  - Business Subscriptions: KES ${rev.subscriptions_collected_kes.toLocaleString()} (${rev.subscriptions_paid_count} paid)`,
            `  - Pending Invoices: KES ${rev.subscriptions_pending_kes.toLocaleString()} (${rev.subscriptions_pending_count} awaiting approval/STK)`,
            `  - Promotional Ads: KES ${rev.ads_collected_kes.toLocaleString()} (${rev.ads_paid_count} campaigns)`,
            `  - Event Boosts: KES ${rev.events_collected_kes.toLocaleString()} (${rev.events_paid_count} events)`,
            `Estimated MRR: KES ${rev.mrr_estimate_kes.toLocaleString()} | Estimated ARR: KES ${rev.arr_estimate_kes.toLocaleString()}`,
            `Founding / Promo Discounts Granted: KES ${rev.discount_granted_kes.toLocaleString()}`,
          ].join('\n'),
        },
        {
          heading: '2. Payment Channels Breakdown',
          body: rev.by_channel
            .map(
              (c) =>
                `${c.label}: KES ${c.collected_kes.toLocaleString()} collected (${c.paid_count} paid) · KES ${c.pending_kes.toLocaleString()} pending (${c.pending_count})`
            )
            .join('\n'),
        },
        {
          heading: '3. Business Cohorts & Near-Cap Conversion',
          body: [
            `Total Businesses: ${coh.total_businesses} | Free: ${coh.free_businesses} | Paid: ${coh.paid_businesses} | Comped: ${coh.comped_businesses} | Exempt (Admin/dev1-21): ${coh.exempt_accounts}`,
            `Discounted Accounts: ${coh.discounted_businesses} | Near SKU Cap (>=80%): ${coh.near_cap_businesses} | Paid/Comped Conversion: ${coh.conversion_rate_pct}%`,
            '',
            ...coh.by_vertical.map(
              (v) =>
                `- ${v.business_type}: ${v.total_businesses} shops (${v.paid_or_comped} paid/comped), Free SKU Cap ${v.free_sku_cap}, ${v.total_skus} SKUs`
            ),
          ].join('\n'),
        },
      ],
      `Maze_Executive_Summary_${new Date().toISOString().slice(0, 10)}.pdf`
    );
  };

  // Existing Governance / Moderation / Policies / Test Lab handlers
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
      await loadAllConsoleData();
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
      await loadAllConsoleData();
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
      await loadAllConsoleData();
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
      await loadAllConsoleData();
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

  const handleSavePoliciesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setPolicyBusy(true);
    try {
      await onSavePolicies({ ...policyDraft, policy_revision: defaultPolicies().policy_revision });
      setFeedback({ type: 'ok', text: 'Policies, Terms & EULA published live to all apps.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save policies',
      });
    } finally {
      setPolicyBusy(false);
    }
  };

  const handleTestAccountsAction = async (action: 'launch' | 'delete' | 'purge_legacy') => {
    setFeedback(null);
    setTestAccountsBusy(true);
    try {
      const res = await api.adminManageTestAccounts(session.token, action);
      setTestAccountsStatus(res);
      await loadAllConsoleData();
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
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text:
          action === 'launch'
            ? `Authorized ${res.active_count}/${res.total_count} development test accounts (dev1–dev21) across all 21 business verticals.`
            : action === 'delete'
              ? 'Deleted all development test accounts (dev1–dev21) and wiped test data.'
              : 'Purged legacy mock records.',
      });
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
      await loadAllConsoleData();
      onDataMutated?.();
      setFeedback({
        type: 'ok',
        text: `Imported ${res.imported_users} user(s), ${res.imported_ledgers} ledger(s), ${res.imported_market_prices} market price(s), ${res.imported_ads} ad(s).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Legacy Upstash import failed',
      });
    } finally {
      setLegacyBusy(false);
    }
  };

  const pendingCount = deepSummary?.revenue.subscriptions_pending_count ?? 0;
  const navItems: Array<{
    id: AdminConsoleSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'summary', label: 'Summary & P&L', icon: BarChart3 },
    { id: 'saas_erp', label: 'SaaS ERP', icon: Landmark },
    { id: 'payments', label: 'Payments & Approvals', icon: CreditCard, badge: pendingCount },
    { id: 'plans', label: 'Plans & 21 Verticals', icon: Layers },
    { id: 'stk', label: 'M-Pesa STK Vault', icon: KeyRound },
    { id: 'vendors', label: 'Businesses & Overrides', icon: Building2 },
    { id: 'accounts', label: 'Accounts & Broadcast', icon: UserCheck },
    { id: 'moderation', label: 'Moderation & Ads', icon: Megaphone },
    { id: 'jobs', label: 'Jobs & DLQ', icon: RotateCcw },
    { id: 'etims_rejections', label: 'eTIMS Rejections', icon: AlertTriangle },
    { id: 'compliance_rules', label: 'Compliance & Rules', icon: Shield },
    { id: 'analytics', label: 'Analytics & ML', icon: BarChart3 },
    { id: 'partners', label: 'Partners & Affiliates', icon: Link2 },
    { id: 'policies', label: 'Policies & Test Lab', icon: Scale },
    { id: 'iota', label: 'Iota Assistant', icon: Sparkles },
  ];

  const departments = [
    { id: 'overview', label: 'Overview', sections: ['summary', 'analytics'] },
    { id: 'commerce', label: 'Commerce & Revenue', sections: ['saas_erp', 'payments', 'plans', 'stk'] },
    { id: 'network', label: 'Business Network', sections: ['vendors', 'accounts', 'partners'] },
    { id: 'trust', label: 'Trust & Operations', sections: ['moderation', 'jobs', 'etims_rejections', 'compliance_rules'] },
    { id: 'governance', label: 'Governance', sections: ['policies', 'iota'] },
  ] as const;
  const activeDepartment = departments.find((department) =>
    (department.sections as readonly string[]).includes(section)
  ) || departments[0];
  const departmentItems = navItems.filter((item) =>
    (activeDepartment.sections as readonly string[]).includes(item.id)
  );

  const allVerticalKeys = Object.keys(pricingDraft.free_sku_limits_by_vertical || {}).sort((a, b) =>
    a.localeCompare(b)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Maze Executive Admin Console"
    >
      {/* Top 3-Zone Executive Header */}
      <header className={`bg-white border-b border-slate-200 shrink-0 transition-[padding] duration-200 ${isHeaderCompact ? 'px-3 py-1.5' : 'px-3 sm:px-6 py-3'}`}>
        <div className={`max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 ${isHeaderCompact ? 'gap-y-1' : ''}`}>
          {/* Left Zone */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isHeaderCompact ? 'Back' : 'Back to App'}
            </button>
            <div className={`flex items-center gap-2 min-w-0 ${isHeaderCompact ? 'hidden' : ''}`}>
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate leading-tight">
                  Maze® Executive Admin Console
                </h2>
                <p className="text-[11px] text-slate-500 truncate">
                  Signed in as <span className="font-mono font-semibold">@{session.username}</span> · Billing, Quotas, Daraja &amp; Platform Governance
                </p>
              </div>
            </div>
          </div>

          {/* Right Zone */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!deepSummary}
              onClick={handleExportCsv}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 ${isHeaderCompact ? 'hidden' : ''}`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span className="hidden sm:inline">CSV</span>
            </button>
            <button
              type="button"
              disabled={!deepSummary}
              onClick={handleExportPdf}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 ${isHeaderCompact ? 'hidden' : ''}`}
            >
              <Download className="w-3.5 h-3.5 text-[#1F5FCF]" />
              <span className="hidden sm:inline">Executive PDF</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAllConsoleData()}
              disabled={loadingSummary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSummary ? 'animate-spin' : ''}`} />
              {!isHeaderCompact && 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('account')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 ${isHeaderCompact ? 'hidden' : ''}`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Account &amp; Help</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Console"
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Department navigation keeps the console organised without changing section behaviour. */}
        <nav
          className={`max-w-[1440px] mx-auto flex items-center gap-1.5 overflow-x-auto overscroll-x-contain ${isHeaderCompact ? 'mt-0' : 'mt-3'} pb-0.5`}
          aria-label="Admin departments"
        >
          {departments.map((department) => {
            const active = activeDepartment.id === department.id;
            return (
              <button
                key={department.id}
                type="button"
                onClick={() => { if (!active) setSection(department.sections[0] as AdminConsoleSection); }}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 min-h-[38px] max-w-full px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-normal break-words leading-tight ${
                  active
                    ? 'bg-[#2EAB48] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {department.label}
              </button>
            );
          })}
        </nav>

        {/* Actions for the selected department; only relevant controls occupy the navigation strip. */}
        <nav
          className={`max-w-[1440px] mx-auto flex flex-wrap items-stretch gap-1.5 ${isHeaderCompact ? 'mt-1' : 'mt-2'}`}
          aria-label={`${activeDepartment.label} sections`}
        >
          {departmentItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex flex-1 basis-[calc(50%-0.375rem)] sm:flex-none sm:basis-auto items-center justify-center gap-1.5 min-w-0 min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0 whitespace-normal break-words text-center leading-tight">{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold shrink-0 ${
                      active ? 'bg-amber-400 text-slate-900' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-5" onScroll={(event) => setIsHeaderCompact(event.currentTarget.scrollTop > 24)}>
        <div className="max-w-[1440px] mx-auto space-y-5">
          {feedback && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-[#D92B2B]'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-slate-500 hover:text-slate-800 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {section === 'saas_erp' && (
            <AdminSaasErpPanel
              sessionToken={session.token}
              onNotify={(msg, tone) =>
                setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
              }
            />
          )}

          {section === 'iota' && <IotaAdminSection sessionToken={session.token} />}

          {section === 'jobs' && (
            <AdminFailedJobsPanel
              sessionToken={session.token}
              onNotify={(msg, tone) =>
                setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
              }
            />
          )}

          {section === 'etims_rejections' && (
            <AdminEtimsRejectionsPanel
              sessionToken={session.token}
              onNotify={(msg, tone) =>
                setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
              }
            />
          )}

          {section === 'compliance_rules' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900">
                    Admin Regulatory Registry &amp; Business Compliance Inspection
                  </h3>
                  <p className="text-slate-500">
                    Select any registered business to inspect effective-dated regulatory rules, verify rule rows, or review audit history.
                  </p>
                </div>
                <MazeSelect
                  value={complianceTargetUid}
                  onChange={(e) => setComplianceTargetUid(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                >
                  <option value={session.uid}>Platform Admin Account ({session.username})</option>
                  {(deepSummary?.vendors || []).map((v) => (
                    <option key={v.uid} value={v.uid}>
                      {v.shop_name} (@{v.username} · {v.business_type})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              {(() => {
                const targetVendor = (deepSummary?.vendors || []).find(
                  (v) => v.uid === complianceTargetUid
                );
                return (
                  <ComplianceDashboardConsole
                    sessionToken={session.token}
                    businessUid={complianceTargetUid}
                    shopName={targetVendor?.shop_name || session.username}
                    businessType={targetVendor?.business_type}
                    actorRole="admin"
                    onNotify={(msg, tone) =>
                      setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
                    }
                  />
                );
              })()}
            </div>
          )}

          {section === 'analytics' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900">
                    Platform Analytics, Forecasting Registry &amp; Scoped API Keys
                  </h3>
                  <p className="text-slate-500">
                    Inspect incremental rollups and ML forecasts for any business, or manage platform-wide (`*`) scoped API keys for GitHub Actions.
                  </p>
                </div>
                <MazeSelect
                  value={analyticsTargetUid}
                  onChange={(e) => setAnalyticsTargetUid(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                >
                  <option value="*">Platform-Wide Keys (*)</option>
                  <option value={session.uid}>Platform Admin Account ({session.username})</option>
                  {(deepSummary?.vendors || []).map((v) => (
                    <option key={v.uid} value={v.uid}>
                      {v.shop_name} (@{v.username} · {v.business_type})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              {(() => {
                const targetVendor = (deepSummary?.vendors || []).find(
                  (v) => v.uid === analyticsTargetUid
                );
                return (
                  <AnalyticsConsole
                    sessionToken={session.token}
                    businessUid={analyticsTargetUid}
                    shopName={
                      analyticsTargetUid === '*'
                        ? 'Platform-Wide'
                        : targetVendor?.shop_name || session.username
                    }
                    actorRole="admin"
                    isAdmin
                    onNotify={(msg, tone) =>
                      setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
                    }
                  />
                );
              })()}
            </div>
          )}

          {section === 'partners' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900">
                    Partner Integration &amp; Affiliate Billing Platform
                  </h3>
                  <p className="text-slate-500">
                    Manage partner onboarding, CSV/JSON/XML catalogue feeds, R2 image sync, signed click tracking, postbacks, monthly statement reconciliation, and ERP commission accruals/receipts.
                  </p>
                </div>
                <MazeSelect
                  value={partnerTargetUid}
                  onChange={(e) => setPartnerTargetUid(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                >
                  <option value={session.uid}>Platform Admin Account ({session.username})</option>
                  {(deepSummary?.vendors || []).map((v) => (
                    <option key={v.uid} value={v.uid}>
                      {v.shop_name} (@{v.username} · {v.business_type})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              {(() => {
                const targetVendor = (deepSummary?.vendors || []).find(
                  (v) => v.uid === partnerTargetUid
                );
                return (
                  <PartnerAffiliateConsole
                    sessionToken={session.token}
                    businessUid={partnerTargetUid}
                    shopName={targetVendor?.shop_name || session.username}
                    onNotify={(msg, tone) =>
                      setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
                    }
                  />
                );
              })()}
            </div>
          )}

          {/* 1. SUMMARY & P&L */}
          {section === 'summary' && (
            <div className="space-y-5">
              <StandardCategoriesPanel token={session.token} />
              <BrandRequestsPanel token={session.token} />
              {/* Primary Financial Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 tabular-nums">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Total Platform Revenue
                  </p>
                  <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
                    KES {(deepSummary?.revenue.total_platform_collected_kes ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Subs {(deepSummary?.revenue.subscriptions_collected_kes ?? 0).toLocaleString()} · Ads{' '}
                    {(deepSummary?.revenue.ads_collected_kes ?? 0).toLocaleString()} · Events{' '}
                    {(deepSummary?.revenue.events_collected_kes ?? 0).toLocaleString()}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Pending Approvals &amp; STK
                  </p>
                  <p className="mt-1.5 text-2xl font-mono font-bold text-amber-700">
                    KES {(deepSummary?.revenue.subscriptions_pending_kes ?? 0).toLocaleString()}
                  </p>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span>{deepSummary?.revenue.subscriptions_pending_count ?? 0} awaiting action</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPayStatusFilter('pending');
                        setSection('payments');
                      }}
                      className="font-semibold text-[#1F5FCF] hover:underline"
                    >
                      Review →
                    </button>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Recurring Run Rate (MRR / ARR)
                  </p>
                  <p className="mt-1.5 text-2xl font-mono font-bold text-emerald-700">
                    KES {(deepSummary?.revenue.mrr_estimate_kes ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Est. ARR: KES {(deepSummary?.revenue.arr_estimate_kes ?? 0).toLocaleString()}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Discounts &amp; Founding Promos
                  </p>
                  <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
                    KES {(deepSummary?.revenue.discount_granted_kes ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {deepSummary?.cohorts.comped_businesses ?? 0} comped ·{' '}
                    {deepSummary?.cohorts.discounted_businesses ?? 0} discounted shops
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Active Business Cohorts
                  </p>
                  <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
                    {deepSummary?.cohorts.total_businesses ?? 0}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {deepSummary?.cohorts.paid_businesses ?? 0} paid ({deepSummary?.cohorts.conversion_rate_pct ?? 0}%) ·{' '}
                    {deepSummary?.cohorts.trial_businesses ?? 0} trial ·{' '}
                    {deepSummary?.cohorts.grace_businesses ?? 0} grace ·{' '}
                    {deepSummary?.cohorts.downgraded_businesses ?? 0} downgraded ·{' '}
                    {deepSummary?.cohorts.exempt_accounts ?? 0} exempt
                  </p>
                </div>
              </div>

              {/* Channel Split + Tier Split */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Subscription Revenue by Payment Channel</h3>
                      <p className="text-[11px] text-slate-500">M-Pesa STK Express, Cash, Manual Till/Paybill, Bank &amp; Card</p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5">Channel</th>
                          <th className="px-3 py-2.5 text-right">Paid</th>
                          <th className="px-3 py-2.5 text-right">Collected (KES)</th>
                          <th className="px-3 py-2.5 text-right">Pending</th>
                          <th className="px-4 py-2.5 text-right">Pending (KES)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                        {(deepSummary?.revenue.by_channel || []).map((row) => (
                          <tr key={row.method} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-sans font-semibold text-slate-900">
                              {row.label}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.paid_count}</td>
                            <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                              {row.collected_kes.toLocaleString()}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-500">{row.pending_count}</td>
                            <td className="px-4 py-2.5 text-right text-amber-700">
                              {row.pending_kes.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Active Businesses &amp; Revenue by Plan</h3>
                      <p className="text-[11px] text-slate-500">Non-exempt businesses grouped by effective tier</p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5">Tier</th>
                          <th className="px-3 py-2.5 text-right">Active Shops</th>
                          <th className="px-3 py-2.5 text-right">Paid Invoices</th>
                          <th className="px-4 py-2.5 text-right">Collected (KES)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                        {(deepSummary?.revenue.by_tier || []).map((row) => (
                          <tr key={row.tier} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-sans">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                                  TIER_BADGE_CLASSES[row.tier]
                                }`}
                              >
                                {row.label}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                              {row.active_businesses}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-600">{row.paid_count}</td>
                            <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                              {row.collected_kes.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Monthly Revenue Trend + Near-Cap Upgrade Alerts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">Monthly Revenue Trend</h3>
                    <p className="text-[11px] text-slate-500">Subscriptions vs Promotional Ads &amp; Event Boosts</p>
                  </div>
                  {(deepSummary?.revenue.by_month || []).length === 0 ? (
                    <p className="px-4 py-6 text-xs text-slate-500 text-center">No settled payments recorded yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-2.5">Month</th>
                            <th className="px-3 py-2.5 text-right">Subscriptions</th>
                            <th className="px-3 py-2.5 text-right">Ads &amp; Events</th>
                            <th className="px-4 py-2.5 text-right">Total (KES)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                          {(deepSummary?.revenue.by_month || []).map((m) => (
                            <tr key={m.month} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{m.month}</td>
                              <td className="px-3 py-2.5 text-right text-slate-700">
                                {m.subscriptions_kes.toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 text-right text-slate-700">
                                {m.ads_events_kes.toLocaleString()}
                              </td>
                              <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                                {m.total_kes.toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        Near-Cap Upgrade Candidates ({deepSummary?.cohorts.near_cap_businesses ?? 0})
                      </h3>
                      <p className="text-[11px] text-slate-500">Businesses at or above 80% of their vertical SKU cap</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVendorCohortFilter('near_cap');
                        setSection('vendors');
                      }}
                      className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                    >
                      Open Directory →
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {(deepSummary?.vendors || []).filter((v) => v.near_sku_cap).length === 0 ? (
                      <p className="px-4 py-6 text-xs text-slate-500 text-center">
                        No businesses currently near their SKU cap.
                      </p>
                    ) : (
                      (deepSummary?.vendors || [])
                        .filter((v) => v.near_sku_cap)
                        .slice(0, 8)
                        .map((v) => (
                          <div key={v.uid} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">
                                {v.shop_name} <span className="font-normal text-slate-500">@{v.username}</span>
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {v.business_type} · Plan: {v.effective_tier}
                              </p>
                            </div>
                            <span className="font-mono font-bold text-amber-700 shrink-0 tabular-nums">
                              {v.sku_count} / {v.max_skus ?? '∞'} SKUs ({v.sku_utilization_pct}%)
                            </span>
                          </div>
                        ))
                    )}
                  </div>
                </section>
              </div>

              {/* 21 Business Verticals Footprint Table */}
              <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">21 Business Verticals — Adoption &amp; Free SKU Policy</h3>
                    <p className="text-[11px] text-slate-500">Dynamic free SKU thresholds, registered shops, and paid conversion per vertical</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('plans')}
                    className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                  >
                    Adjust Vertical SKU Caps →
                  </button>
                </div>
                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="px-4 py-2.5">Business Vertical</th>
                        <th className="px-3 py-2.5 text-right">Free SKU Cap</th>
                        <th className="px-3 py-2.5 text-right">Total Shops</th>
                        <th className="px-3 py-2.5 text-right">Paid / Comped</th>
                        <th className="px-4 py-2.5 text-right">Live SKUs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                      {(deepSummary?.cohorts.by_vertical || []).map((v) => (
                        <tr key={v.business_type} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2 font-sans font-semibold text-slate-900">
                            {v.business_type}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">{v.free_sku_cap} SKUs</td>
                          <td className="px-3 py-2 text-right text-slate-900 font-semibold">{v.total_businesses}</td>
                          <td className="px-3 py-2 text-right text-emerald-700">{v.paid_or_comped}</td>
                          <td className="px-4 py-2 text-right text-slate-600">{v.total_skus.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Revenue by Payment Purpose + Failed STK Error Logs */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">Revenue by Payment Purpose</h3>
                    <p className="text-[11px] text-slate-500">Platform collections tagged by SUBSCRIPTION, AD_PROMOTION &amp; EVENT_BOOST</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5">Purpose</th>
                          <th className="px-3 py-2.5 text-right">Paid</th>
                          <th className="px-3 py-2.5 text-right">Failed STK</th>
                          <th className="px-4 py-2.5 text-right">Collected (KES)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                        {(deepSummary?.revenue.by_purpose || []).map((row) => (
                          <tr key={row.purpose} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-sans font-semibold text-slate-900">
                              {row.label}
                              <span className="ml-1.5 font-mono text-[10px] text-slate-500">{row.purpose}</span>
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.paid_count}</td>
                            <td className="px-3 py-2.5 text-right text-[#D92B2B]">{row.failed_count}</td>
                            <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                              {row.collected_kes.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Failed M-Pesa STK Logs ({(deepSummary?.failed_stk_logs || []).length})
                      </h3>
                      <p className="text-[11px] text-slate-500">Recent declined, timed-out, or errored STK prompts across platform &amp; shop tills</p>
                    </div>
                  </div>
                  {(deepSummary?.failed_stk_logs || []).length === 0 ? (
                    <p className="px-4 py-6 text-xs text-slate-500 text-center">No failed STK Push attempts logged.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                      {(deepSummary?.failed_stk_logs || []).slice(0, 20).map((log) => (
                        <div key={log.id} className="px-4 py-2.5 text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 truncate">
                              {log.shop_name || (log.username ? `@${log.username}` : log.owner_uid)} ·{' '}
                              <span className="font-mono text-[10px] text-slate-500">{log.payment_purpose}</span>
                            </span>
                            <span className="font-mono font-bold text-[#D92B2B] shrink-0 tabular-nums">
                              KES {Number(log.amount_kes || 0).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            {log.phone} · {log.error_message}
                          </p>
                          <p className="text-[10px] text-slate-400 font-mono">
                            {new Date(log.created_at).toLocaleString()}
                            {log.result_code !== undefined ? ` · Code ${log.result_code}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Immutable Admin Audit Log */}
              <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Immutable Admin Audit Log ({(deepSummary?.admin_audit_logs || []).length})
                  </h3>
                  <p className="text-[11px] text-slate-500">Recorded cash approvals, direct activations, comp/founding overrides, and pricing updates</p>
                </div>
                {(deepSummary?.admin_audit_logs || []).length === 0 ? (
                  <p className="px-4 py-6 text-xs text-slate-500 text-center">No admin financial actions logged yet.</p>
                ) : (
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="px-4 py-2">When</th>
                          <th className="px-3 py-2">Admin</th>
                          <th className="px-3 py-2">Action</th>
                          <th className="px-3 py-2">Target</th>
                          <th className="px-3 py-2">Ref &amp; Reason</th>
                          <th className="px-4 py-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(deepSummary?.admin_audit_logs || []).slice(0, 50).map((entry) => (
                          <tr key={entry.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                              {new Date(entry.created_at).toLocaleString()}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                              @{entry.actor_username}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                              {entry.action}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                              {entry.target_username ? `@${entry.target_username}` : entry.target_uid || 'platform'}
                            </td>
                            <td className="px-3 py-2 text-[11px] text-slate-600 max-w-xs truncate">
                              {entry.reference ? `[${entry.reference}] ` : ''}
                              {entry.reason || entry.details || '—'}
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                              {typeof entry.amount_kes === 'number'
                                ? `KES ${entry.amount_kes.toLocaleString()}`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 2. PAYMENTS & CASH APPROVALS */}
          {section === 'payments' && (
            <div className="space-y-5">
              {/* Record Direct Cash / Bank / Manual M-Pesa Payment */}
              <form
                onSubmit={handleRecordDirectPayment}
                className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Record Direct Walk-In / Cash / Bank Subscription Payment
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Immediately activates the selected plan &amp; refreshes the merchant's signed offline license.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-700 tabular-nums">
                    Auto Price: KES {directExpectedAmount.finalAmt.toLocaleString()}
                    {directExpectedAmount.discPct > 0
                      ? ` (${directExpectedAmount.discPct}% Founding Discount off ${directExpectedAmount.base.toLocaleString()})`
                      : ''}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <div className="lg:col-span-2 relative" ref={directBizPickerRef}>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Business Account (Search by shop, @username, town, or UID)
                    </label>
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={
                          directBizDropdownOpen
                            ? directBizQuery
                            : directSelectedVendor
                              ? `${directSelectedVendor.shop_name} (@${directSelectedVendor.username})`
                              : directBizQuery
                        }
                        onFocus={() => {
                          setDirectBizDropdownOpen(true);
                        }}
                        onClick={() => setDirectBizDropdownOpen(true)}
                        onChange={(e) => {
                          setDirectBizQuery(e.target.value);
                          setDirectBizDropdownOpen(true);
                        }}
                        placeholder="Search business name, @username, town..."
                        aria-label="Search Business Account"
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white pl-8 pr-14 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                      />
                      {(directUid || directBizQuery) && (
                        <button
                          type="button"
                          onClick={() => {
                            setDirectUid('');
                            setDirectBizQuery('');
                            setDirectBizDropdownOpen(true);
                          }}
                          className="absolute right-2 px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {directSelectedVendor && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-700">
                          {directSelectedVendor.business_type}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 font-semibold text-emerald-700">
                          {directSelectedVendor.exempt ? 'EXEMPT' : directSelectedVendor.effective_tier}
                        </span>
                        {directSelectedVendor.town && (
                          <span>
                            {directSelectedVendor.town}
                            {directSelectedVendor.county ? `, ${directSelectedVendor.county}` : ''}
                          </span>
                        )}
                      </div>
                    )}

                    {directBizDropdownOpen && (
                      <div className="absolute left-0 right-0 mt-1 z-40 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                        <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-semibold text-slate-500">
                          <span>
                            {directFilteredVendors.length} of {(deepSummary?.vendors || []).length} businesses
                          </span>
                          <button
                            type="button"
                            onClick={() => setDirectBizDropdownOpen(false)}
                            className="text-slate-500 hover:text-slate-800"
                          >
                            Close
                          </button>
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                          {directFilteredVendors.length === 0 ? (
                            <p className="px-3 py-3 text-xs text-slate-500">
                              No business matches &ldquo;{directBizQuery.trim()}&rdquo;.
                            </p>
                          ) : (
                            directFilteredVendors.map((v) => {
                              const selected = v.uid === directUid;
                              return (
                                <button
                                  key={v.uid}
                                  type="button"
                                  onClick={() => {
                                    setDirectUid(v.uid);
                                    setDirectBizQuery('');
                                    setDirectBizDropdownOpen(false);
                                  }}
                                  className={`w-full text-left px-3 py-2 text-xs hover:bg-emerald-50/70 transition-colors flex items-center justify-between gap-2 ${
                                    selected ? 'bg-emerald-50 font-semibold text-emerald-950' : 'text-slate-800'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold">
                                      {v.shop_name}{' '}
                                      <span className="font-normal text-slate-500">(@{v.username})</span>
                                    </p>
                                    <p className="text-[10px] text-slate-500 truncate">
                                      {v.business_type}
                                      {v.town || v.county ? ` · ${[v.town, v.county].filter(Boolean).join(', ')}` : ''}
                                      {v.discount_pct > 0 ? ` · ${v.discount_pct}% Founding` : ''}
                                    </p>
                                  </div>
                                  <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                    {v.exempt ? 'EXEMPT' : v.effective_tier}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Plan</label>
                    <MazeSelect
                      value={directTier}
                      onChange={(e) => setDirectTier(e.target.value as SubscriptionTierId)}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {SUBSCRIPTION_TIER_ORDER.filter((t) => t !== 'free').map((t) => (
                        <option key={t} value={t}>
                          {pricingDraft.subscription_tiers[t].label}
                        </option>
                      ))}
                    </MazeSelect>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cycle</label>
                    <MazeSelect
                      value={directBilling}
                      onChange={(e) => setDirectBilling(e.target.value as 'monthly' | 'annual')}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="annual">Annual</option>
                    </MazeSelect>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Method</label>
                    <MazeSelect
                      value={directMethod}
                      onChange={(e) => setDirectMethod(e.target.value as SubscriptionPaymentMethod)}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="cash">Cash (In-Person)</option>
                      <option value="mpesa_manual">M-Pesa Till / Paybill</option>
                      <option value="bank_transfer">Bank Transfer / EFT</option>
                      <option value="card">Card / PDQ</option>
                    </MazeSelect>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Amount Override (KES)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={directCustomAmount}
                      onChange={(e) => setDirectCustomAmount(e.target.value)}
                      placeholder={String(directExpectedAmount.finalAmt)}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    required
                    value={directRef}
                    onChange={(e) => setDirectRef(e.target.value)}
                    placeholder="Cash receipt #, M-Pesa code, or Bank EFT ref *"
                    className="sm:w-72 min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={directNotes}
                    onChange={(e) => setDirectNotes(e.target.value)}
                    placeholder="Collector / audit reason * (e.g. Received at Westlands desk)"
                    className="flex-1 min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={directBusy || !directUid}
                    className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 min-h-[38px] whitespace-nowrap"
                  >
                    {directBusy ? 'Recording...' : 'Record & Activate Plan'}
                  </button>
                </div>
              </form>

              {/* Subscription Invoices & Cash Approval Queue */}
              <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/70">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 w-full lg:w-auto">
                    {(
                      [
                        { id: 'pending', label: `Pending (${pendingCount})` },
                        { id: 'paid', label: 'Paid' },
                        { id: 'failed', label: 'Failed' },
                        { id: 'cancelled', label: 'Rejected / Cancelled' },
                        { id: 'all', label: 'All Invoices' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setPayStatusFilter(st.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold min-w-0 truncate text-center ${
                          payStatusFilter === st.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <MazeSelect
                      value={payMethodFilter}
                      onChange={(e) => setPayMethodFilter(e.target.value as 'all' | SubscriptionPaymentMethod)}
                      className="min-h-[34px] rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    >
                      <option value="all">All Methods</option>
                      <option value="mpesa_stk">M-Pesa STK</option>
                      <option value="cash">Cash</option>
                      <option value="mpesa_manual">Manual M-Pesa</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="card">Card</option>
                    </MazeSelect>
                    <SearchWidget
                      variant="merchant"
                      mode="inline"
                      value={payQuery}
                      onChange={setPayQuery}
                      placeholder="Filter shop, @username, ref..."
                      label="Filter invoices"
                      ariaLabel="Filter subscription invoices"
                      className="w-full sm:w-auto sm:min-w-[220px]"
                    />
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[34rem] overflow-y-auto">
                  {filteredPayments.length === 0 ? (
                    <p className="px-4 py-8 text-center text-xs text-slate-500">
                      No subscription invoices match the selected filter.
                    </p>
                  ) : (
                    filteredPayments.map((p) => {
                      const rowBusy = resolveBusyId === p.id;
                      const isPending = p.status === 'pending';
                      return (
                        <div
                          key={p.id}
                          className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900">
                                {p.shop_name || `@${p.username || p.uid}`}
                              </span>
                              {p.username && (
                                <span className="font-mono text-slate-500">@{p.username}</span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase ${
                                  TIER_BADGE_CLASSES[p.tier]
                                }`}
                              >
                                {p.tier} · {p.billing}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                {METHOD_LABELS[p.method] || p.method}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold text-[11px] uppercase ${
                                  p.status === 'paid'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : p.status === 'pending'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-red-50 text-red-700 border border-red-200'
                                }`}
                              >
                                {p.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 font-mono tabular-nums">
                              Amount: <strong className="text-slate-900">KES {p.amount_kes.toLocaleString()}</strong>
                              {p.discount_pct > 0
                                ? ` (Base ${p.base_amount_kes.toLocaleString()} · -${p.discount_pct}%)`
                                : ''}
                              {p.mpesa_receipt ? ` · Receipt: ${p.mpesa_receipt}` : ''}
                              {p.reference ? ` · Ref: ${p.reference}` : ''}
                              {p.phone ? ` · Phone: ${p.phone}` : ''}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Created {new Date(p.created_at).toLocaleString()}
                              {p.paid_at ? ` · Settled ${new Date(p.paid_at).toLocaleString()}` : ''}
                              {p.marked_paid_by ? ` by @${p.marked_paid_by}` : ''}
                              {p.notes ? ` · Note: ${p.notes}` : ''}
                            </p>
                          </div>

                          {isPending && (
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <input
                                  type="text"
                                  value={resolveRefs[p.id] ?? p.reference ?? ''}
                                  onChange={(e) =>
                                    setResolveRefs((prev) => ({ ...prev, [p.id]: e.target.value }))
                                  }
                                  placeholder="Receipt / Ref *"
                                  className="w-32 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono"
                                />
                                <input
                                  type="text"
                                  value={resolveNotes[p.id] ?? ''}
                                  onChange={(e) =>
                                    setResolveNotes((prev) => ({ ...prev, [p.id]: e.target.value }))
                                  }
                                  placeholder="Audit reason *"
                                  className="w-36 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                                />
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleResolvePayment(p, 'mark_paid')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Mark as Paid
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleResolvePayment(p, 'reject')}
                                className="px-2.5 py-1.5 rounded-lg border border-red-200 text-[#D92B2B] font-semibold hover:bg-red-50 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </div>
          )}

          {/* 3. PLANS & 21 BUSINESS VERTICALS POLICY MATRIX */}
          {section === 'plans' && (
            <form onSubmit={handleSavePricing} className="space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Dynamic Company Policy — 5 Subscription Plans, 21 Vertical SKU Caps &amp; Promotions
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Changes publish immediately to Node &amp; Cloudflare Worker enforcement, pricing UI, and offline license issuance.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPricingDraft(defaultPricingConfig());
                      setFeedback({
                        type: 'ok',
                        text: 'Loaded default company policy schedule. Click Save Live Policy to publish.',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to Defaults
                  </button>
                  <button
                    type="submit"
                    disabled={pricingSaving}
                    className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                  >
                    {pricingSaving ? 'Saving Policy...' : 'Save Live Policy'}
                  </button>
                </div>
              </div>

              {/* 5 Subscription Plans */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
                {SUBSCRIPTION_TIER_ORDER.map((tierId) => {
                  const spec = pricingDraft.subscription_tiers[tierId];
                  const updateSpec = (patch: Partial<typeof spec>) =>
                    setPricingDraft((prev) => ({
                      ...prev,
                      subscription_tiers: {
                        ...prev.subscription_tiers,
                        [tierId]: { ...spec, ...patch },
                      },
                    }));
                  const renderNullableField = (
                    label: string,
                    field: 'max_skus' | 'max_tills' | 'max_users' | 'max_managers' | 'max_branches',
                    minVal: number
                  ) => {
                    const currentVal = spec[field];
                    const isUnlimited = currentVal === null || currentVal === undefined;
                    return (
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <label className="text-[11px] font-semibold text-slate-600">{label}</label>
                          <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isUnlimited}
                              onChange={(e) =>
                                updateSpec({
                                  [field]: e.target.checked
                                    ? null
                                    : Math.max(minVal, field === 'max_skus' ? 300 : minVal || 1),
                                })
                              }
                            />
                            ∞
                          </label>
                        </div>
                        <input
                          type="number"
                          min={minVal}
                          disabled={isUnlimited}
                          value={isUnlimited ? '' : currentVal}
                          placeholder={isUnlimited ? 'Unlimited' : String(minVal)}
                          onChange={(e) =>
                            updateSpec({
                              [field]: Math.max(minVal, Number(e.target.value) || minVal),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
                        />
                      </div>
                    );
                  };

                  return (
                    <div
                      key={tierId}
                      className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5 flex flex-col"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold uppercase ${TIER_BADGE_CLASSES[tierId]}`}
                        >
                          {tierId}
                        </span>
                        {tierId === 'free' && (
                          <span className="text-[10px] font-semibold text-slate-500">Base Cap</span>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          Plan Name
                        </label>
                        <input
                          type="text"
                          value={spec.label}
                          onChange={(e) => updateSpec({ label: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          Tagline
                        </label>
                        <input
                          type="text"
                          value={spec.tagline}
                          onChange={(e) => updateSpec({ tagline: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Monthly KES
                          </label>
                          <input
                            type="number"
                            min={0}
                            disabled={tierId === 'free'}
                            value={spec.monthly_kes}
                            onChange={(e) =>
                              updateSpec({ monthly_kes: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Annual KES
                          </label>
                          <input
                            type="number"
                            min={0}
                            disabled={tierId === 'free'}
                            value={spec.annual_kes}
                            onChange={(e) =>
                              updateSpec({ annual_kes: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums disabled:bg-slate-100"
                          />
                        </div>
                        {renderNullableField('Max SKUs', 'max_skus', 5)}
                        {renderNullableField('Max Tills', 'max_tills', 1)}
                        {renderNullableField('Max Users', 'max_users', 1)}
                        {renderNullableField('Managers', 'max_managers', 0)}
                        {renderNullableField('Branches', 'max_branches', 1)}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Grace Days
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={90}
                            value={spec.offline_grace_days ?? 3}
                            onChange={(e) =>
                              updateSpec({
                                offline_grace_days: Math.max(0, Math.min(90, Number(e.target.value) || 0)),
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Modular KRA eTIMS Add-on Pricing */}
              <section className="bg-white rounded-2xl border border-emerald-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Modular KRA eTIMS Integration Add-on (Free &amp; Starter Plans)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Growth, Business, and Enterprise plans include KRA eTIMS (OSCU &amp; VSCU) FREE. Free and Starter merchants can unlock eTIMS as a modular add-on at these rates.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                    Included Free on Growth+
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      eTIMS Add-on Monthly Rate (KES)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pricingDraft.etims_addon_monthly_kes ?? 1000}
                      onChange={(e) =>
                        setPricingDraft((prev) => ({
                          ...prev,
                          etims_addon_monthly_kes: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      eTIMS Add-on Annual Rate (KES)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pricingDraft.etims_addon_annual_kes ?? 10000}
                      onChange={(e) =>
                        setPricingDraft((prev) => ({
                          ...prev,
                          etims_addon_annual_kes: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono font-bold tabular-nums"
                    />
                  </div>
                </div>
              </section>

              {/* 21 Business Verticals x 5 Tiers Dynamic SKU Quota Matrix */}
              <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Dynamic SKU Quota Matrix — 21 Business Verticals × 5 Tiers
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Customize Free, Starter, and Growth SKU caps per business vertical. Business &amp; Enterprise default to Unlimited (∞). Changing Free syncs directly with vertical free caps.
                  </p>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                        <th className="px-3 py-2.5 min-w-[200px]">Business Vertical</th>
                        {SUBSCRIPTION_TIER_ORDER.map((tId) => (
                          <th key={tId} className="px-3 py-2.5 min-w-[115px] text-right">
                            {tId} SKUs
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {allVerticalKeys.map((vertical) => {
                        const rowMatrix = pricingDraft.business_type_configs?.[vertical];
                        const freeVal =
                          typeof rowMatrix?.free === 'number'
                            ? rowMatrix.free
                            : (pricingDraft.free_sku_limits_by_vertical[vertical] ?? 120);
                        return (
                          <tr key={vertical} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-semibold text-slate-800">{vertical}</td>
                            {SUBSCRIPTION_TIER_ORDER.map((tierCol) => {
                              const currentCell =
                                tierCol === 'free'
                                  ? freeVal
                                  : rowMatrix?.[tierCol] !== undefined
                                    ? rowMatrix[tierCol]
                                    : pricingDraft.subscription_tiers[tierCol].max_skus;
                              const isInf = currentCell === null || currentCell === undefined;
                              const updateCell = (nextVal: number | null) => {
                                setPricingDraft((prev) => {
                                  const prevConfigs = { ...(prev.business_type_configs || {}) };
                                  const fallbackRow = {
                                    free: prev.free_sku_limits_by_vertical[vertical] ?? 120,
                                    starter: prev.subscription_tiers.starter.max_skus,
                                    growth: prev.subscription_tiers.growth.max_skus,
                                    business: prev.subscription_tiers.business.max_skus,
                                    enterprise: prev.subscription_tiers.enterprise.max_skus,
                                  };
                                  const existingRow = prevConfigs[vertical]
                                    ? { ...prevConfigs[vertical] }
                                    : fallbackRow;
                                  existingRow[tierCol] = nextVal;
                                  prevConfigs[vertical] = existingRow;
                                  return {
                                    ...prev,
                                    business_type_configs: prevConfigs,
                                    free_sku_limits_by_vertical:
                                      tierCol === 'free' && typeof nextVal === 'number'
                                        ? {
                                            ...prev.free_sku_limits_by_vertical,
                                            [vertical]: nextVal,
                                          }
                                        : prev.free_sku_limits_by_vertical,
                                  };
                                });
                              };
                              return (
                                <td key={tierCol} className="px-3 py-1.5 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {tierCol !== 'free' && (
                                      <label
                                        title="Unlimited (∞)"
                                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-indigo-700 cursor-pointer"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={isInf}
                                          onChange={(e) =>
                                            updateCell(
                                              e.target.checked
                                                ? null
                                                : (pricingDraft.subscription_tiers[tierCol].max_skus ?? 1500)
                                            )
                                          }
                                        />
                                        ∞
                                      </label>
                                    )}
                                    <input
                                      type="number"
                                      min={5}
                                      max={500000}
                                      disabled={isInf}
                                      value={isInf ? '' : currentCell}
                                      placeholder={isInf ? '∞' : '0'}
                                      onChange={(e) =>
                                        updateCell(Math.max(5, Math.min(500000, Number(e.target.value) || 5)))
                                      }
                                      className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono font-bold text-right tabular-nums disabled:bg-slate-100 disabled:text-slate-400"
                                    />
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Sponsored Ad Tiers & Event Boost Pricing */}
              <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Tag className="w-4 h-4 text-[#1F5FCF]" />
                  Sponsored Ad Tiers &amp; Community Event Boost Pricing
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {(['starter', 'growth', 'featured'] as AdTierId[]).map((adId) => {
                    const tier = pricingDraft.ad_tiers[adId];
                    return (
                      <div key={adId} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase font-mono text-slate-900">{adId}</span>
                          <span className="text-[10px] font-semibold text-indigo-700">Rank #{tier.priority_rank}</span>
                        </div>
                        <input
                          type="text"
                          value={tier.label}
                          onChange={(e) =>
                            setPricingDraft((prev) => ({
                              ...prev,
                              ad_tiers: { ...prev.ad_tiers, [adId]: { ...tier, label: e.target.value } },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600">KES</label>
                            <input
                              type="number"
                              min={1}
                              value={tier.amount_kes}
                              onChange={(e) =>
                                setPricingDraft((prev) => ({
                                  ...prev,
                                  ad_tiers: {
                                    ...prev.ad_tiers,
                                    [adId]: { ...tier, amount_kes: Math.max(1, Number(e.target.value) || 1) },
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600">Days</label>
                            <input
                              type="number"
                              min={1}
                              max={365}
                              value={tier.duration_days}
                              onChange={(e) =>
                                setPricingDraft((prev) => ({
                                  ...prev,
                                  ad_tiers: {
                                    ...prev.ad_tiers,
                                    [adId]: { ...tier, duration_days: Math.max(1, Number(e.target.value) || 1) },
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                    <span className="text-xs font-bold uppercase font-mono text-slate-900">Event Boost</span>
                    <div className="grid grid-cols-1 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600">Boost Fee (KES)</label>
                        <input
                          type="number"
                          min={1}
                          value={pricingDraft.event_boost_kes}
                          onChange={(e) =>
                            setPricingDraft((prev) => ({
                              ...prev,
                              event_boost_kes: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600">Duration (Days)</label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={pricingDraft.event_boost_days}
                          onChange={(e) =>
                            setPricingDraft((prev) => ({
                              ...prev,
                              event_boost_days: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </form>
          )}

          {/* 4. MULTI-PURPOSE PLATFORM M-PESA STK PUSH VAULT */}
          {section === 'stk' && (
            <div className="space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Platform M-Pesa Daraja STK Push Profiles (Encrypted Vault)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Configure separate Paybill or Buy Goods Till credentials for Business Subscriptions, Promotional Ads, Event Boosts, or custom purposes. Consumer keys &amp; passkeys are encrypted at rest and never exposed back to browsers.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {stkProfiles.map((p) => {
                  const draft = stkDrafts[p.purpose];
                  if (!draft) return null;
                  const saving = stkSavingPurpose === p.purpose;
                  const isCore = ['subscriptions', 'ads', 'events'].includes(p.purpose);
                  const isConfigured = Boolean(
                    p.has_consumer_key && p.has_consumer_secret && p.has_passkey && p.shortcode
                  );
                  const isCustom = isConfigured && !p.uses_env_fallback;
                  return (
                    <div
                      key={p.purpose}
                      className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-bold">
                              {p.purpose}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                isConfigured
                                  ? isCustom
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-sky-50 text-sky-700 border-sky-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {isConfigured
                                ? isCustom
                                  ? 'Custom Vault Ready'
                                  : 'Env Fallback Active'
                                : 'Not Configured'}
                            </span>
                          </div>
                          <h4 className="mt-1 text-sm font-bold text-slate-900">{draft.label}</h4>
                          <p className="text-[11px] text-slate-500">{draft.description}</p>
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.enabled}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, enabled: e.target.checked },
                              }))
                            }
                          />
                          Enabled
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Profile Label
                          </label>
                          <input
                            type="text"
                            value={draft.label}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, label: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Account Reference Prefix
                          </label>
                          <input
                            type="text"
                            value={draft.account_reference_prefix}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, account_reference_prefix: e.target.value },
                              }))
                            }
                            placeholder="e.g. MAZE-SUB"
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Daraja Environment
                          </label>
                          <MazeSelect
                            value={draft.env}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, env: e.target.value as DarajaEnv },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="sandbox">Sandbox (Testing)</option>
                            <option value="production">Production (Live KES)</option>
                          </MazeSelect>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Channel Type
                          </label>
                          <MazeSelect
                            value={draft.shortcode_type}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: {
                                  ...draft,
                                  shortcode_type: e.target.value as DarajaShortcodeType,
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="paybill">Paybill (CustomerPayBillOnline)</option>
                            <option value="till">Buy Goods Till (CustomerBuyGoodsOnline)</option>
                          </MazeSelect>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            {draft.shortcode_type === 'till' ? 'Till Number (PartyB)' : 'Paybill Shortcode'}
                          </label>
                          <input
                            type="text"
                            value={draft.shortcode}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, shortcode: e.target.value },
                              }))
                            }
                            placeholder="e.g. 174379"
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Store / Head Office Shortcode {draft.shortcode_type === 'till' ? '(Till HO)' : '(Optional)'}
                          </label>
                          <input
                            type="text"
                            value={draft.store_shortcode}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, store_shortcode: e.target.value },
                              }))
                            }
                            placeholder={draft.shortcode_type === 'till' ? 'Head Office Paybill for Till' : 'Optional'}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                            Consumer Key {p.has_consumer_key ? `(${p.consumer_key_masked || 'Saved'})` : ''}
                          </label>
                          <PasswordInput
                            value={draft.consumer_key}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, consumer_key: e.target.value },
                              }))
                            }
                            placeholder={p.has_consumer_key ? 'Leave blank to keep saved' : 'Enter Consumer Key'}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                            Consumer Secret {p.has_consumer_secret ? '(Saved)' : ''}
                          </label>
                          <PasswordInput
                            value={draft.consumer_secret}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, consumer_secret: e.target.value },
                              }))
                            }
                            placeholder={p.has_consumer_secret ? 'Leave blank to keep saved' : 'Enter Secret'}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                            Lipa Na M-Pesa Passkey {p.has_passkey ? `(${p.passkey_masked || 'Saved'})` : ''}
                          </label>
                          <PasswordInput
                            value={draft.passkey}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, passkey: e.target.value },
                              }))
                            }
                            placeholder={p.has_passkey ? 'Leave blank to keep saved' : 'Enter Passkey'}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                          Callback URL (Auto-routed to /api/mpesa/platform-callback/{p.purpose})
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="url"
                            value={draft.callback_url}
                            onChange={(e) =>
                              setStkDrafts((prev) => ({
                                ...prev,
                                [p.purpose]: { ...draft, callback_url: e.target.value },
                              }))
                            }
                            placeholder="Uses server default callback URL if empty"
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-mono"
                          />
                          {p.callback_url && (
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(p.callback_url || '');
                                setFeedback({ type: 'ok', text: `Copied callback URL for ${p.purpose}.` });
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                              title="Copy Callback URL"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSaveStkProfile(p.purpose, true)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Clear Keys
                          </button>
                          {!isCore && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeleteCustomStkProfile(p.purpose)}
                              className="px-2.5 py-1.5 rounded-lg border border-red-200 text-[11px] font-semibold text-[#D92B2B] hover:bg-red-50 disabled:opacity-50"
                            >
                              Delete Profile
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveStkProfile(p.purpose, false)}
                          className="px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                        >
                          {saving ? 'Encrypting & Saving...' : 'Save Encrypted Profile'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Custom Purpose STK Profile */}
              <form
                onSubmit={handleCreateCustomStkPurpose}
                className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
              >
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  Add Additional Platform STK Purpose
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={newStkPurpose}
                    onChange={(e) => setNewStkPurpose(e.target.value)}
                    placeholder="Purpose key (e.g. hardware_pos)"
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={newStkLabel}
                    onChange={(e) => setNewStkLabel(e.target.value)}
                    placeholder="Display Name"
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newStkPrefix}
                    onChange={(e) => setNewStkPrefix(e.target.value)}
                    placeholder="Acct Ref Prefix (e.g. MAZE-HW)"
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={Boolean(stkSavingPurpose)}
                    className="px-4 py-1.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                  >
                    Create STK Profile
                  </button>
                </div>
                <input
                  type="text"
                  value={newStkDesc}
                  onChange={(e) => setNewStkDesc(e.target.value)}
                  placeholder="Optional description of what this M-Pesa STK Push collects..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </form>
            </div>
          )}

          {/* 5. BUSINESSES, TRIALS & FOUNDING OVERRIDES */}
          {section === 'vendors' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-wrap items-stretch gap-1.5 w-full">
                  {(
                    [
                      { id: 'all', label: `All (${deepSummary?.vendors.length ?? 0})` },
                      {
                        id: 'founding',
                        label: `Founding (${(deepSummary?.vendors || []).filter((x) => x.discount_pct > 0 || Boolean(x.override?.lifetime_founding)).length})`,
                      },
                      { id: 'near_cap', label: `Near SKU Cap (${deepSummary?.cohorts.near_cap_businesses ?? 0})` },
                      { id: 'trial', label: `30d Trial (${deepSummary?.cohorts.trial_businesses ?? 0})` },
                      { id: 'grace', label: `Grace (${deepSummary?.cohorts.grace_businesses ?? 0})` },
                      { id: 'downgraded', label: `Downgraded (${deepSummary?.cohorts.downgraded_businesses ?? 0})` },
                      { id: 'paid', label: `Paying (${deepSummary?.cohorts.paid_businesses ?? 0})` },
                      { id: 'comped', label: `Comped (${deepSummary?.cohorts.comped_businesses ?? 0})` },
                      { id: 'free', label: `Free (${deepSummary?.cohorts.free_businesses ?? 0})` },
                      { id: 'exempt', label: `Exempt (${deepSummary?.cohorts.exempt_accounts ?? 0})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setVendorCohortFilter(f.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold min-w-0 truncate text-center ${
                        vendorCohortFilter === f.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <MazeSelect
                    value={vendorVerticalFilter}
                    onChange={(e) => setVendorVerticalFilter(e.target.value)}
                    className="min-h-[34px] rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  >
                    <option value="all">All 21 Verticals</option>
                    {allVerticalKeys.map((vert) => (
                      <option key={vert} value={vert}>
                        {vert}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="search"
                    value={vendorQuery}
                    onChange={(e) => setVendorQuery(e.target.value)}
                    placeholder="Search shop, @username, town..."
                    className="sm:w-56 min-h-[34px] rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs"
                  />
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                {filteredVendors.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-500">No businesses match the current filters.</p>
                ) : (
                  filteredVendors.map((v) => {
                    const isEditing = editingOverrideUid === v.uid;
                    const utilPct = Math.min(100, Math.max(0, v.sku_utilization_pct || 0));
                    return (
                      <div key={v.uid} className="p-4 space-y-3 text-xs">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900">{v.shop_name}</span>
                              <span className="font-mono text-slate-500">@{v.username}</span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                {v.business_type}
                              </span>
                              {v.exempt ? (
                                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 font-mono font-bold text-[10px] uppercase">
                                  EXEMPT · {v.exempt_reason === 'admin' ? 'Admin' : 'dev1–21'} · Unlimited
                                </span>
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase ${
                                    TIER_BADGE_CLASSES[v.effective_tier]
                                  }`}
                                >
                                  {v.effective_tier}
                                  {v.comped ? ' (COMPED)' : ''}
                                </span>
                              )}
                              {(v.discount_pct > 0 || v.override?.lifetime_founding) && !v.exempt && (
                                <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono font-bold text-[10px]">
                                  Founding Partner{v.discount_pct > 0 ? ` · ${v.discount_pct}% OFF` : ''}
                                </span>
                              )}
                              {!v.exempt && v.on_growth_trial && (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px] uppercase">
                                  30d Growth Trial
                                </span>
                              )}
                              {!v.exempt && v.downgrade_stage === 'grace_period' && (
                                <span className="px-2 py-0.5 rounded-md bg-red-50 text-[#D92B2B] border border-red-200 font-bold text-[10px] uppercase">
                                  Grace Period
                                </span>
                              )}
                              {!v.exempt && v.downgrade_stage === 'downgraded' && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 font-bold text-[10px] uppercase">
                                  Downgraded
                                </span>
                              )}
                              {v.etims_enabled && (
                                <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 font-mono font-bold text-[10px] uppercase">
                                  eTIMS: {v.etims_source || 'active'}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                              <span>
                                SKUs: <strong>{v.sku_count}</strong> / {fmtLimit(v.max_skus)}
                                {v.max_skus ? ` (${utilPct}%)` : ''}
                              </span>
                              <span>
                                Staff Users: <strong>{v.staff_count}</strong> / {fmtLimit(v.max_users)}
                                {(v.paused_staff_count || 0) > 0
                                  ? ` (${v.paused_staff_count} paused)`
                                  : ''}
                              </span>
                              <span>
                                Managers: <strong>{v.manager_count}</strong> / {fmtLimit(v.max_managers)}
                              </span>
                              <span>Tills Limit: {fmtLimit(v.max_tills)}</span>
                              {v.paid_until && !v.exempt && (
                                <span>Paid Until: {new Date(v.paid_until).toLocaleDateString()}</span>
                              )}
                              {v.trial_ends_at && v.on_growth_trial && !v.exempt && (
                                <span>Trial Ends: {new Date(v.trial_ends_at).toLocaleDateString()}</span>
                              )}
                              {v.override?.lifetime_founding ? (
                                <span>Comp: Lifetime Founding</span>
                              ) : (
                                v.override?.expires_at && (
                                  <span>Comp Ends: {new Date(v.override.expires_at).toLocaleDateString()}</span>
                                )
                              )}
                            </div>

                            {v.max_skus !== null && !v.exempt && (
                              <div className="w-full max-w-md h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    utilPct >= 95
                                      ? 'bg-red-600'
                                      : utilPct >= 80
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-600'
                                  }`}
                                  style={{ width: `${utilPct}%` }}
                                />
                              </div>
                            )}
                          </div>

                          {!v.exempt && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  isEditing ? setEditingOverrideUid(null) : openVendorOverrideEditor(v)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                <Sliders className="w-3.5 h-3.5 text-[#1F5FCF]" />
                                {isEditing ? 'Close Override' : 'Founding / Comp Override'}
                              </button>
                            </div>
                          )}
                        </div>

                        {isEditing && !v.exempt && (
                          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                            <p className="text-[11px] font-bold text-indigo-950">
                              Admin Founding Partner Selection, Higher-Tier Comp, or Rate Lock for {v.shop_name}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Comp Free Higher Tier
                                </label>
                                <MazeSelect
                                  value={overrideTier}
                                  onChange={(e) =>
                                    setOverrideTier(e.target.value as SubscriptionTierId | 'none')
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                >
                                  <option value="none">None (Standard Billing)</option>
                                  <option value="starter">Comp: Starter Tier</option>
                                  <option value="growth">Comp: Growth Tier</option>
                                  <option value="business">Comp: Business Tier</option>
                                  <option value="enterprise">Comp: Enterprise Tier</option>
                                </MazeSelect>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Comp Expiry * (Unless Lifetime Founding)
                                </label>
                                <input
                                  type="date"
                                  disabled={overrideLifetimeFounding}
                                  value={overrideLifetimeFounding ? '' : overrideExpires}
                                  onChange={(e) => setOverrideExpires(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-100"
                                />
                                <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={overrideLifetimeFounding}
                                    onChange={(e) => setOverrideLifetimeFounding(e.target.checked)}
                                    className="rounded border-indigo-300"
                                  />
                                  Lifetime Founding Member
                                </label>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Founding Discount (0–100%)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={overrideDiscount}
                                  onChange={(e) => setOverrideDiscount(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Reason / Program Note *
                                </label>
                                <input
                                  type="text"
                                  value={overrideReason}
                                  onChange={(e) => setOverrideReason(e.target.value)}
                                  placeholder="e.g. Founding Beta Partner 2026"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={overrideBusy}
                                onClick={() => void handleSaveVendorOverride(v.uid, true)}
                                className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-[#D92B2B] font-semibold hover:bg-red-50 disabled:opacity-50"
                              >
                                Clear Override
                              </button>
                              <button
                                type="button"
                                disabled={overrideBusy}
                                onClick={() => void handleSaveVendorOverride(v.uid, false)}
                                className="px-3.5 py-1.5 rounded-lg bg-[#1F5FCF] text-white font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                              >
                                {overrideBusy ? 'Applying...' : 'Apply Override'}
                              </button>
                            </div>

                            {(v.effective_tier === 'enterprise' || v.import_limit_waived) && (
                              <label className="flex min-h-[44px] items-center justify-between gap-3 text-[11px] font-semibold text-slate-700">
                                No daily product upload limit
                                <input
                                  type="checkbox"
                                  className="h-5 w-5"
                                  checked={Boolean(v.import_limit_waived)}
                                  onChange={(e) => void handleImportWaiver(v.uid, e.target.checked)}
                                />
                              </label>
                            )}

                            {/* Admin KRA eTIMS Access Override */}
                            <div className="pt-3 mt-2 border-t border-indigo-200/80 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[11px] font-bold text-teal-950">
                                  Admin KRA eTIMS Access Override (Free / Starter Modular Unlock)
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                                    v.etims_enabled
                                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {v.etims_enabled
                                    ? `Active (${v.etims_source || 'override'})${v.etims_expires_at ? ` · Until ${new Date(v.etims_expires_at).toLocaleDateString()}` : ''}`
                                    : 'eTIMS Locked'}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    eTIMS Expiry Date (Optional)
                                  </label>
                                  <input
                                    type="date"
                                    value={etimsOverrideExpires}
                                    onChange={(e) => setEtimsOverrideExpires(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    eTIMS Audit Reason *
                                  </label>
                                  <input
                                    type="text"
                                    value={etimsOverrideReason}
                                    onChange={(e) => setEtimsOverrideReason(e.target.value)}
                                    placeholder="e.g. KRA Pilot Compliance Grant"
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                  />
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={etimsOverrideBusy}
                                  onClick={() => void handleSaveVendorEtimsOverride(v.uid, false)}
                                  className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-[#D92B2B] font-semibold hover:bg-red-50 disabled:opacity-50"
                                >
                                  Revoke eTIMS Override
                                </button>
                                <button
                                  type="button"
                                  disabled={etimsOverrideBusy}
                                  onClick={() => void handleSaveVendorEtimsOverride(v.uid, true)}
                                  className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
                                >
                                  {etimsOverrideBusy ? 'Saving...' : 'Grant / Extend eTIMS Access'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 6. ACCOUNTS & BROADCAST */}
          {section === 'accounts' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Registered Accounts</p>
                  <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                    {adminOverview?.stats.users_total ?? '—'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {adminOverview ? `${adminOverview.stats.consumers_count} households · ${adminOverview.stats.vendors_count} vendors` : ''}
                  </p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Review Queue</p>
                  <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                    {adminOverview ? `${adminOverview.stats.suspended_count} / ${adminOverview.stats.unverified_count}` : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500">Suspended · Unverified</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Public Marketplace</p>
                  <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                    {adminOverview ? `${adminOverview.stats.vendor_listings_count} / ${adminOverview.stats.market_prices_count}` : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500">Vendor Listings · Crowd Prices</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Ads &amp; Events</p>
                  <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                    {adminOverview ? `${adminOverview.stats.ads_published_count} / ${adminOverview.stats.events_count}` : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500">Live Ads · Local Events</p>
                </div>
              </div>

              <form onSubmit={handleBroadcastAnnouncement} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Megaphone className="w-4 h-4 text-[#1F5FCF]" />
                    Official Maze Broadcast
                  </h4>
                  <p className="text-xs text-slate-500">
                    Deliver an official platform announcement across every Household &amp; Business inbox.
                  </p>
                </div>
                <textarea
                  rows={3}
                  value={announcementDraft}
                  onChange={(e) => setAnnouncementDraft(e.target.value)}
                  maxLength={1200}
                  placeholder="Write an announcement, scheduled release note, or policy notice..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-slate-400">
                    {announcementDraft.length}/1200 chars · Zero private household inspection enforced
                  </span>
                  <button
                    type="submit"
                    disabled={announcementBusy || !announcementDraft.trim()}
                    className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                  >
                    {announcementBusy ? 'Sending...' : 'Send Broadcast'}
                  </button>
                </div>
              </form>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Registered Accounts Governance ({accountsTotal ?? accounts.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Manage verification, account roles, and suspension without inspecting private household ledgers.
                      </p>
                    </div>
                    {loadingAccounts && <span className="text-xs text-slate-500">Loading...</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-stretch gap-1.5 w-full sm:w-auto">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'vendor', label: 'Vendors' },
                          { id: 'consumer', label: 'Households' },
                          { id: 'admin', label: 'Admins' },
                          { id: 'unverified', label: 'Unverified' },
                          { id: 'suspended', label: 'Suspended' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setAccountsFilter(f.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold min-w-0 truncate text-center ${
                            accountsFilter === f.id
                              ? 'bg-[#1F5FCF] text-white'
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <SearchWidget
                      variant="merchant"
                      mode="inline"
                      value={accountsQuery}
                      onChange={setAccountsQuery}
                      placeholder="Search username, email, shop..."
                      label="Search accounts"
                      ariaLabel="Search accounts and staff"
                      className="flex-1 min-w-[200px]"
                    />
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[28rem] overflow-y-auto">
                  {accounts.map((acc) => {
                    const isSelf = acc.uid === session.uid;
                    const isSuspended = acc.approved === false;
                    const rowBusy = managingUid === acc.uid;
                    return (
                      <div key={acc.uid} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-slate-900 truncate">
                            @{acc.username}{' '}
                            <span className="font-normal text-slate-500">
                              · {acc.admin ? 'Admin' : acc.role === 'vendor' ? `Vendor (${acc.business_type || 'Shop'})` : 'Household'}
                              {acc.shop_name ? ` · ${acc.shop_name}` : ''}
                              {isTestAccountUid(acc.uid) ? ' · Test Account (Exempt)' : ''}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {acc.email || 'No email'} ·{' '}
                            <span className={acc.email_verified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                              {acc.email_verified ? 'Verified' : 'Unverified'}
                            </span>
                            {isSuspended ? <span className="text-red-700 font-semibold"> · Suspended</span> : null}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {!acc.email_verified && acc.email && (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleManageAccount(acc.uid, 'verify_email')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-semibold"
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
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold"
                            >
                              {acc.role === 'vendor' ? 'Set Household' : 'Set Vendor'}
                            </button>
                          )}
                          {!isSelf && (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() =>
                                void handleManageAccount(acc.uid, 'set_role', { admin: !acc.admin })
                              }
                              className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-[#1F5FCF] text-[11px] font-semibold"
                            >
                              {acc.admin ? 'Revoke Admin' : 'Make Admin'}
                            </button>
                          )}
                          {!isSelf && (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() =>
                                void handleManageAccount(acc.uid, 'set_approved', { approved: isSuspended })
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                isSuspended
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                  : 'border-amber-300 bg-amber-50 text-amber-800'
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
                                  className="px-2.5 py-1 rounded-lg bg-[#D92B2B] text-white text-[11px] font-semibold"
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
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold"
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
                            setAccountsHasMore(Boolean(next.has_more));
                          } finally {
                            setLoadingMoreAccounts(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                      >
                        {loadingMoreAccounts ? 'Loading...' : `Load more (${accounts.length} of ${accountsTotal ?? '?'})`}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 7. MODERATION & ADS */}
          {section === 'moderation' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch gap-1.5 w-full sm:w-auto">
                  {[
                    { id: 'ads' as const, label: `Sponsored Ads (${adminAds.length})` },
                    { id: 'listings' as const, label: `Vendor Listings (${adminOverview?.recent_vendor_listings.length ?? 0})` },
                    { id: 'prices' as const, label: `Market Prices (${adminOverview?.recent_market_prices.length ?? 0})` },
                    { id: 'events' as const, label: `Local Events (${adminOverview?.recent_events.length ?? 0})` },
                    { id: 'canonical_catalog' as const, label: 'Canonical Catalogue & Queue' },
                  ].map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setModSection(sec.id)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold min-w-0 truncate text-center ${
                        modSection === sec.id ? 'bg-[#1F5FCF] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                  className="sm:w-64 min-h-[34px] rounded-xl border border-slate-300 px-3 py-1 text-xs"
                />
              </div>

              {modSection === 'ads' && (
                <div className="space-y-4">
                  <form onSubmit={handleCreateOfficialAd} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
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

                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {adminAds.map((ad) => {
                      const live = ad.status === 'published' && ad.active;
                      const rowBusy = modBusyId === ad.id;
                      return (
                        <div key={ad.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              {ad.title} · <span className="font-normal text-slate-500">{ad.shop_name || ad.sponsor} · {ad.status}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{ad.description}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleModerateAd(ad.id, live ? 'suspend' : 'publish')}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                live ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {live ? 'Suspend' : 'Publish'}
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleModerateAd(ad.id, 'delete')}
                              className="px-2 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {modSection === 'listings' && (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {(adminOverview?.recent_vendor_listings || []).map((lst) => (
                    <div key={lst.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ProductThumbnail title={lst.product} department={lst.business_type || lst.category} imageUrl={lst.image_url} size="sm" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {lst.product} · Ksh {Number(lst.price ?? 0).toLocaleString()} / {lst.unit}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {lst.shop_name} (@{lst.vendor_username}) · {lst.town}, {lst.county}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={modBusyId === lst.id}
                        onClick={() => void handleModerateContent('delete_vendor_listing', lst.id)}
                        className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold shrink-0"
                      >
                        Unpublish
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {modSection === 'prices' && (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {(adminOverview?.recent_market_prices || []).map((entry) => (
                    <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ProductThumbnail title={entry.product} imageUrl={entry.image_url} size="sm" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {entry.product} · Ksh {Number(entry.price ?? 0).toLocaleString()} / {entry.qty} {entry.unit}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {entry.store} · {entry.display_name} · {entry.date}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={modBusyId === entry.id}
                        onClick={() => void handleModerateContent('delete_market_price', entry.id)}
                        className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {modSection === 'events' && (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {(adminOverview?.recent_events || []).map((evt) => (
                    <div key={evt.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {evt.title} · {evt.event_date} · {evt.county} {evt.is_featured ? '· Featured' : ''}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {evt.venue} · {evt.organizer_name} (@{evt.owner_username})
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={modBusyId === evt.id}
                          onClick={() => void handleModerateContent('feature_event', evt.id, !evt.is_featured)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold"
                        >
                          <Star className="w-3 h-3" />
                          {evt.is_featured ? 'Unfeature' : 'Feature'}
                        </button>
                        <button
                          type="button"
                          disabled={modBusyId === evt.id}
                          onClick={() => void handleModerateContent('delete_event', evt.id)}
                          className="px-2.5 py-1 rounded-lg border border-red-200 text-[#D92B2B] text-[11px] font-semibold"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {modSection === 'canonical_catalog' && (
                <CanonicalCatalogModerationPanel />
              )}
            </div>
          )}

          {/* 8. POLICIES, TEST LAB & LEGACY IMPORT */}
          {section === 'policies' && (
            <div className="space-y-5">
              <form onSubmit={handleSavePoliciesSubmit} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Release Portal, Privacy Policy, Terms &amp; EULA
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Publishes live across Household &amp; Business apps, login legal links, and PDF downloads.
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
                      setFeedback({ type: 'ok', text: 'Reset copy to latest defaults. Click Publish to apply.' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Copy
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Latest App Version</label>
                    <input
                      type="text"
                      value={policyDraft.latest_android_version}
                      onChange={(e) => setPolicyDraft((s) => ({ ...s, latest_android_version: e.target.value }))}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Download Portal URL</label>
                    <input
                      type="url"
                      value={policyDraft.android_download_url}
                      onChange={(e) => setPolicyDraft((s) => ({ ...s, android_download_url: e.target.value }))}
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                {/* No-Card Media Storage Adapter & /downloads Direct Artifact Overrides */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Media Storage Adapter
                      </label>
                      <MazeSelect
                        value={policyDraft.storage_mode || 'd1_inline_webp'}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({
                            ...s,
                            storage_mode: e.target.value as 'd1_inline_webp' | 'cloudflare_r2',
                          }))
                        }
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                      >
                        <option value="d1_inline_webp">
                          Zero-Card D1 Inline WebP (&lt;80KB) — Default
                        </option>
                        <option value="cloudflare_r2">
                          Cloudflare R2 Bucket Storage
                        </option>
                      </MazeSelect>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Zero-Card mode stores deduplicated WebP images inside D1/KV with zero R2 billing card required.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-200/80">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Consumer Android APK URL (/downloads)
                      </label>
                      <input
                        type="url"
                        value={policyDraft.download_urls?.android_consumer || ''}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({
                            ...s,
                            download_urls: {
                              ...s.download_urls,
                              android_consumer: e.target.value || undefined,
                            },
                          }))
                        }
                        placeholder="https://.../maze-consumer.apk (blank = GitHub release)"
                        className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Business POS Android APK URL (/downloads)
                      </label>
                      <input
                        type="url"
                        value={policyDraft.download_urls?.android_business || ''}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({
                            ...s,
                            download_urls: {
                              ...s.download_urls,
                              android_business: e.target.value || undefined,
                            },
                          }))
                        }
                        placeholder="https://.../maze-business.apk (blank = GitHub release)"
                        className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Consumer Windows EXE URL (/downloads)
                      </label>
                      <input
                        type="url"
                        value={policyDraft.download_urls?.windows_consumer || ''}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({
                            ...s,
                            download_urls: {
                              ...s.download_urls,
                              windows_consumer: e.target.value || undefined,
                            },
                          }))
                        }
                        placeholder="https://.../Maze-Consumer-Setup.exe (blank = GitHub release)"
                        className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Business POS Windows EXE URL (/downloads)
                      </label>
                      <input
                        type="url"
                        value={policyDraft.download_urls?.windows_business || ''}
                        onChange={(e) =>
                          setPolicyDraft((s) => ({
                            ...s,
                            download_urls: {
                              ...s.download_urls,
                              windows_business: e.target.value || undefined,
                            },
                          }))
                        }
                        placeholder="https://.../Maze-Business-Setup.exe (blank = GitHub release)"
                        className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch gap-1.5">
                  {[
                    { id: 'terms' as const, label: 'Terms & EULA' },
                    { id: 'privacy' as const, label: 'Privacy Policy' },
                    { id: 'ads' as const, label: 'Ad Policy' },
                    { id: 'setup' as const, label: 'Setup Guide' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPolicySubTab(p.id)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold min-w-0 truncate text-center ${
                        policySubTab === p.id ? 'bg-[#1F5FCF] text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={8}
                  value={
                    policySubTab === 'terms'
                      ? policyDraft.terms_of_service
                      : policySubTab === 'privacy'
                        ? policyDraft.privacy_policy
                        : policySubTab === 'ads'
                          ? policyDraft.ad_policy
                          : policyDraft.setup_guide
                  }
                  onChange={(e) =>
                    setPolicyDraft((s) => ({
                      ...s,
                      ...(policySubTab === 'terms'
                        ? { terms_of_service: e.target.value }
                        : policySubTab === 'privacy'
                          ? { privacy_policy: e.target.value }
                          : policySubTab === 'ads'
                            ? { ad_policy: e.target.value }
                            : { setup_guide: e.target.value }),
                    }))
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                />

                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono text-slate-400">
                    Updated {policyDraft.updated || 'pending'}
                  </span>
                  <button
                    type="submit"
                    disabled={policyBusy}
                    className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                  >
                    {policyBusy ? 'Publishing...' : 'Publish Policies & EULA'}
                  </button>
                </div>
              </form>

              <TenantStoragePanel
                sessionToken={session.token}
                allowBusinessOverride
                onNotify={(msg, tone) =>
                  setFeedback({ type: tone === 'err' ? 'err' : 'ok', text: msg })
                }
              />

              {/* Development Test Accounts (dev1-dev21, Exempt) */}
              <div className="bg-white rounded-2xl border border-indigo-200 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Wrench className="w-4 h-4 text-indigo-700" />
                      Development Test Accounts (dev1–dev21 · Subscription Exempt)
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Exempt accounts bypass subscription charges with unlimited SKUs &amp; staff. Production credentials are configured only through Cloudflare secrets.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-indigo-800">
                    {testAccountsStatus ? `${testAccountsStatus.active_count} / ${testAccountsStatus.total_count} Active` : '—'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={testAccountsBusy}
                    onClick={() => void handleTestAccountsAction('launch')}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {testAccountsBusy ? 'Working...' : 'Authorize / Sync dev1–dev21'}
                  </button>
                  <button
                    type="button"
                    disabled={testAccountsBusy || (testAccountsStatus?.active_count || 0) === 0}
                    onClick={() => void handleTestAccountsAction('delete')}
                    className="px-4 py-2 rounded-xl border border-red-300 bg-white text-xs font-semibold text-[#D92B2B] disabled:opacity-50"
                  >
                    Delete Test Accounts &amp; Data
                  </button>
                  {import.meta.env.VITE_APP_ENV !== 'production' && (
                    <button
                      type="button"
                      disabled={testAccountsBusy}
                      onClick={() => void handleTestAccountsAction('purge_legacy')}
                      className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 disabled:opacity-50"
                    >
                      Purge Legacy Mock Data
                    </button>
                  )}
                  {testAccountsStatus && (
                    <button
                      type="button"
                      onClick={() => setShowTestAccountsList((v) => !v)}
                      className="ml-auto text-xs font-semibold text-indigo-700 hover:underline"
                    >
                      {showTestAccountsList ? 'Hide Roster' : 'View Roster'}
                    </button>
                  )}
                </div>

                {showTestAccountsList && testAccountsStatus && (
                  <div className="rounded-xl border border-indigo-200 divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {testAccountsStatus.accounts.map((acc) => (
                      <div key={acc.uid} className="px-3 py-2 flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">
                          <span className="font-mono text-indigo-700">{acc.username}</span> · {acc.shop_name} ({acc.business_type})
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {acc.active ? 'Active · Exempt' : 'Removed'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Legacy Upstash Migration */}
              <form onSubmit={handleLegacyImport} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">Legacy Upstash Migration Import</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="url"
                    value={legacyUrl}
                    onChange={(e) => setLegacyUrl(e.target.value)}
                    placeholder="https://....upstash.io"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <PasswordInput
                    value={legacyToken}
                    onChange={(e) => setLegacyToken(e.target.value)}
                    placeholder="Upstash REST Token"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={legacyBusy}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                  >
                    {legacyBusy ? 'Importing...' : 'Run Legacy Import'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
