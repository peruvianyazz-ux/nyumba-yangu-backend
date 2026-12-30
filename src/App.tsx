import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionButton } from './components/ui/ActionButton';
import { PublicBusinessPage, parsePublicBusinessSlug } from './components/business/PublicBusinessPage';
import {
  AlertCircle,
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  HelpCircle,
  LayoutGrid,
  MessageSquare,
  Receipt,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Store,
  User,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { AccountAndHelpModal } from './components/AccountAndHelpModal.tsx';
import { setStaffToken, loadStaffRole } from './lib/staffSession.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { CalendarView } from './components/CalendarView.tsx';
import { GlobalSearchPalette } from './components/GlobalSearchPalette.tsx';
import { DownloadsView } from './components/DownloadsView.tsx';
import { MarketPricesView } from './components/MarketPricesView.tsx';
import { PlannerView } from './components/PlannerView.tsx';
import { PurchasesView, type PurchasePrefill } from './components/PurchasesView.tsx';
import { resolveProductThumbnailUrl } from './components/ProductThumbnail.tsx';
import { SummaryView } from './components/SummaryView.tsx';
import { SupportChatModal } from './components/SupportChatModal.tsx';
import { IotaPanel } from './components/IotaPanel.tsx';
import { VaultUnlockModal } from './components/VaultUnlockModal.tsx';
import { PermissionsHardwareModal } from './components/PermissionsHardwareModal.tsx';
import { FloatingNav } from './components/ui/FloatingNav.tsx';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import { ApiHttpError, api } from './lib/api.ts';
import type { MazeBusinessTab, MazeSearchPortal } from './lib/globalSearch.ts';
import {
  clearDecryptedFileCacheForUser,
  createClientVaultBundle,
  decryptVaultState,
  encryptVaultState,
  sha256PlaintextHex,
  unwrapDekWithPassword,
  wrapDekWithPassword,
} from './lib/crypto.ts';
import { firebaseSignOut, testConnection } from './lib/firebase.ts';
import { StaffDeviceGate } from './components/business/StaffDeviceGate.tsx';
import {
  IS_BUSINESS_FLAVOR,
  IS_CONSUMER_FLAVOR,
  IS_UNIFIED_FLAVOR,
} from './lib/appFlavor.ts';

const BusinessApp = React.lazy(() =>
  import('./components/BusinessApp.tsx').then((m) => ({ default: m.BusinessApp }))
);
const BusinessAccountGate = React.lazy(() =>
  import('./components/BusinessAccountGate.tsx').then((m) => ({
    default: m.BusinessAccountGate,
  }))
);
const MarketplaceMallView = React.lazy(() =>
  import('./components/MarketplaceMallView.tsx').then((m) => ({
    default: m.MarketplaceMallView,
  }))
);
const PersonalFinanceConsole = React.lazy(() =>
  import('./components/personalFinance/PersonalFinanceConsole.tsx').then((m) => ({
    default: m.PersonalFinanceConsole,
  }))
);
import {
  clearAccountCache,
  emptyAccountCache,
  loadAccountCache,
  loadConsumerLocation,
  saveAccountCache,
  saveConsumerLocation,
  type AccountLocalCache,
} from './lib/localCache.ts';
import {
  townsForCounty,
  type ConsumerLocationPreference,
} from './shared/kenyaLocations.ts';
import { estimateKenyaCorridorFare } from './shared/kenyaTransportRoutes.ts';
import {
  APP_VERSION,
  applyChanges,
  defaultPolicies,
  diffChanges,
  emptyHouseholdData,
  finishSync,
  isBuiltinReleasePortalUrl,
  isNewerVersion,
  resolveConflict,
  resolveLiveDownloadUrl,
  stripStaticProducts,
  withStaticProducts,
} from './shared/syncCore.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type ChatMessage,
  type ChatThreadSummary,
  type HouseholdData,
  type LocalEvent,
  type Policies,
  type SessionInfo,
  type SyncConflict,
} from './shared/types.ts';

import { useSystemBackNavigation } from './hooks/useSystemBackNavigation.ts';

type MainTab = 'calendar' | 'purchases' | 'planner' | 'finance' | 'summary' | 'prices' | 'more';
type PortalKind = 'consumer' | 'vendor';

const POLL_INTERVAL_MS = 600_000; // 10-minute background data sync
const CHAT_MARK_POLL_MS = 90_000; // 90-second lightweight unread check (free-tier friendly)
const EDIT_DEBOUNCE_MS = 10_000; // 10-second write coalescing debounce for Cloudflare D1 free tier

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
}

function isDownloadPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return clean === '/downloads' || clean === '/download' || clean === '/releases';
}

function isBusinessPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return clean === '/business' || clean.startsWith('/business/');
}

function parseMarketplaceRoute(): { open: boolean; storeSlug: string | null } {
  if (typeof window === 'undefined') return { open: false, storeSlug: null };
  const host = window.location.hostname.toLowerCase();
  const pathname = window.location.pathname;
  const clean = pathname.replace(/\/+$/, '');
  const storeMatch = clean.match(/^\/store\/([a-z0-9_-]+)/i);
  if (storeMatch) {
    return { open: true, storeSlug: storeMatch[1].toLowerCase() };
  }
  const lower = clean.toLowerCase();
  if (lower === '/marketplace' || lower === '/mall' || host.startsWith('shop.')) {
    return { open: true, storeSlug: null };
  }
  return { open: false, storeSlug: null };
}

function isMainTab(value: unknown): value is MainTab {
  return value === 'calendar' || value === 'purchases' || value === 'planner' ||
    value === 'finance' || value === 'summary' || value === 'prices' || value === 'more';
}

function canonicalPeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

export default function App() {
  // One global back dispatcher covers consumer, business, Mall and nested overlays.
  useSystemBackNavigation();
  const [booting, setBooting] = useState(true);
  const [showDownloads, setShowDownloads] = useState(() =>
    typeof window !== 'undefined' ? isDownloadPath(window.location.pathname) : false
  );
  const [mallRoute, setMallRoute] = useState<{ open: boolean; storeSlug: string | null }>(() =>
    parseMarketplaceRoute()
  );
  const [mallInitialTab, setMallInitialTab] = useState<'home' | 'explore'>('home');
  const mallReturnPathRef = useRef<string | null>(null);
  const mallChatReturnRef = useRef(false);
  const [portal, setPortal] = useState<PortalKind>(() => {
    if (IS_BUSINESS_FLAVOR) return 'vendor';
    if (IS_CONSUMER_FLAVOR) return 'consumer';
    return typeof window !== 'undefined' && isBusinessPath(window.location.pathname)
      ? 'vendor'
      : 'consumer';
  });
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [cache, setCache] = useState<AccountLocalCache>(emptyAccountCache);
  const [consumerLocation, setConsumerLocation] = useState<ConsumerLocationPreference | null>(null);
  const [policies, setPolicies] = useState<Policies>(defaultPolicies);
  const [activeTab, setActiveTab] = useState<MainTab>('calendar');
  const [calendarResetSeq, setCalendarResetSeq] = useState(0);

  const scrollViewportToTop = useCallback((smooth = false) => {
    if (typeof window === 'undefined') return;
    const behavior: ScrollBehavior = smooth ? 'smooth' : 'auto';
    window.scrollTo({ top: 0, left: 0, behavior });
    document.documentElement?.scrollTo?.({ top: 0, left: 0, behavior });
    document.body?.scrollTo?.({ top: 0, left: 0, behavior });
  }, []);

  useEffect(() => {
    scrollViewportToTop(false);
  }, [activeTab, scrollViewportToTop]);

  const [desktopMoreOpen, setDesktopMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const selectMainTab = useCallback(
    (nextTab: MainTab) => {
      setDesktopMoreOpen(false);
      if (nextTab === 'calendar') {
        setCalendarResetSeq((n) => n + 1);
      }
      if (nextTab === activeTab) {
        scrollViewportToTop(true);
        return;
      }
      if (typeof window !== 'undefined') {
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const currentState =
          window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};
        // Annotate the current tab before adding the destination. Android/system
        // Back can then restore a Maze tab instead of replaying unrelated pages.
        window.history.replaceState({ ...currentState, mazeAppTab: activeTab }, '', currentUrl);
        window.history.pushState({ ...currentState, mazeAppTab: nextTab }, '', currentUrl);
      }
      setActiveTab(nextTab);
    },
    [activeTab, scrollViewportToTop]
  );

  useEffect(() => {
    if (!desktopMoreOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setDesktopMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [desktopMoreOpen]);
  const [syncing, setSyncing] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState('');
  const [chatInitialTopic, setChatInitialTopic] = useState('');
  const [pendingPeerThreads, setPendingPeerThreads] = useState<Record<string, ChatThreadSummary>>({});
  const [hasUnreadChat, setHasUnreadChat] = useState(false);
  const [accountModal, setAccountModal] = useState<{
    open: boolean;
    tab: 'account' | 'help' | 'admin';
  }>({ open: false, tab: 'account' });
  const [permissionsModalOpen, setPermissionsModalOpen] = useState(false);
  const [purchasePrefill, setPurchasePrefill] = useState<PurchasePrefill | null>(null);
  const [events, setEvents] = useState<LocalEvent[]>([]);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [requestedBusinessSearchTab, setRequestedBusinessSearchTab] = useState<{
    tab: MazeBusinessTab;
    erpTab?: string;
    nonce: number;
  } | null>(null);
  const [businessSearchAccess, setBusinessSearchAccess] = useState<
    'business' | 'business-finance' | 'business-cashier'
  >('business');

  // Strictly in-memory Vault Data Encryption Key (never persisted in localStorage)
  const [vaultDek, setVaultDek] = useState<Uint8Array | null>(null);
  const [vaultVersion, setVaultVersion] = useState<number>(1);
  const [showVaultUnlock, setShowVaultUnlock] = useState(false);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const activeThreadIdRef = useRef(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const vaultDekRef = useRef<Uint8Array | null>(vaultDek);
  vaultDekRef.current = vaultDek;
  const vaultVersionRef = useRef<number>(vaultVersion);
  vaultVersionRef.current = vaultVersion;
  const lastPushedVaultHashRef = useRef<string>('');
  const syncTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);

  const lockAndWipeDek = useCallback(() => {
    if (vaultDekRef.current) {
      vaultDekRef.current.fill(0);
    }
    vaultDekRef.current = null;
    setVaultDek(null);
    setVaultVersion(1);
    lastPushedVaultHashRef.current = '';
    setShowVaultUnlock(false);
  }, []);

  const notify = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const durationMs = toast.tone === 'err' ? 6500 : 4000;
    const t = window.setTimeout(() => setToast(null), durationMs);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onSearchShortcut = (event: KeyboardEvent) => {
      if (!sessionRef.current || event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setGlobalSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onSearchShortcut);
    return () => window.removeEventListener('keydown', onSearchShortcut);
  }, []);

  useEffect(() => {
    const onUnauthorized = (ev: Event) => {
      if (!sessionRef.current) return;
      const custom = ev as CustomEvent<{ message?: string }>;
      lockAndWipeDek();
      setConsumerLocation(null);
      setSession(null);
      notify(
        custom.detail?.message || 'Your session has expired. Please sign in again.',
        'err'
      );
    };
    window.addEventListener('maze:unauthorized', onUnauthorized);
    return () => window.removeEventListener('maze:unauthorized', onUnauthorized);
  }, [lockAndWipeDek, notify]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      setShowDownloads(isDownloadPath(window.location.pathname));
      setMallRoute(parseMarketplaceRoute());
      const historyState = event.state as { mazeAppTab?: unknown } | null;
      const historyTab = historyState?.mazeAppTab;
      if (isMainTab(historyTab)) {
        setActiveTab(historyTab);
      }
      if (IS_BUSINESS_FLAVOR) {
        setPortal('vendor');
      } else if (IS_CONSUMER_FLAVOR) {
        setPortal('consumer');
      } else {
        setPortal(isBusinessPath(window.location.pathname) ? 'vendor' : 'consumer');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const isVendor = portal === 'vendor' && !showDownloads && !mallRoute.open;
    document.title = showDownloads
      ? 'Downloads — Maze® (Nyumba Yangu & Business)'
      : mallRoute.open
        ? mallRoute.storeSlug
          ? `Storefront — Maze® Mall`
          : 'Maze® Mall — Kenya Multi-Vendor Marketplace'
        : isVendor
          ? 'Maze® Business — Vendor Stock, Quick POS & Store Prices'
          : 'Maze® — Nyumba Yangu | Household & Market Manager';

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isVendor ? '#2EAB48' : '#1F5FCF');
    }
    const faviconEl = document.querySelector('link[rel="icon"]');
    if (faviconEl) {
      faviconEl.setAttribute('href', isVendor ? '/business-icon.png' : '/favicon.png');
    }
    const appleEl = document.querySelector('link[rel="apple-touch-icon"]');
    if (appleEl) {
      appleEl.setAttribute(
        'href',
        isVendor ? '/business-apple-touch-icon.png' : '/apple-touch-icon.png'
      );
    }
    const manifestEl = document.querySelector('link[rel="manifest"]');
    if (manifestEl) {
      manifestEl.setAttribute('href', isVendor ? '/business-manifest.json' : '/manifest.json');
    }
  }, [portal, showDownloads]);

  useEffect(() => {
    if (session?.role === 'vendor' && !session.admin && portal !== 'vendor') setPortal('vendor');
  }, [session?.role, session?.admin, portal]);

  const navigatePortal = useCallback((next: PortalKind) => {
    const resolved: PortalKind = IS_BUSINESS_FLAVOR
      ? 'vendor'
      : IS_CONSUMER_FLAVOR
        ? 'consumer'
        : next;
    setPortal(resolved);
    setShowDownloads(false);
    setMallRoute({ open: false, storeSlug: null });
    if (typeof window !== 'undefined' && IS_UNIFIED_FLAVOR) {
      const targetPath = resolved === 'vendor' ? '/business' : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ ...(window.history.state || {}) }, '', targetPath);
      }
    }
  }, []);

  const openDownloads = useCallback(() => {
    setShowDownloads(true);
    setMallRoute({ open: false, storeSlug: null });
    if (typeof window !== 'undefined' && !isDownloadPath(window.location.pathname)) {
      window.history.pushState({ ...(window.history.state || {}), mazeDownloadsEntry: true }, '', '/downloads');
    }
  }, []);

  const closeDownloads = useCallback(() => {
    setShowDownloads(false);
    if (typeof window !== 'undefined' && isDownloadPath(window.location.pathname)) {
      // Replace the Downloads route in place; pushing the destination leaves a
      // stale Downloads entry that makes the next Back action appear random.
      window.history.replaceState(
        { mazeAppTab: activeTab },
        '',
        portal === 'vendor' ? '/business' : '/'
      );
    }
  }, [portal, activeTab]);

  const openMarketplaceMall = useCallback((slug: string | null = null, initialTab: 'home' | 'explore' = 'home') => {
    setShowDownloads(false);
    setMallInitialTab(initialTab);
    setMallRoute({ open: true, storeSlug: slug || null });
    if (typeof window !== 'undefined') {
      const currentPath = window.location.pathname;
      const alreadyInMall = currentPath === '/marketplace' || currentPath.startsWith('/store/');
      if (!alreadyInMall) mallReturnPathRef.current = currentPath;
      const targetPath = slug ? `/store/${encodeURIComponent(slug)}` : '/marketplace';
      if (currentPath !== targetPath) {
        window.history.pushState(
          { ...(window.history.state || {}), mazeMallEntry: true, mazeMallReturnPath: currentPath },
          '',
          targetPath
        );
      }
    }
  }, []);

  const closeMarketplaceMall = useCallback(() => {
    if (typeof window === 'undefined') {
      setMallRoute({ open: false, storeSlug: null });
      return;
    }
    const stateReturnPath =
      typeof window.history.state?.mazeMallReturnPath === 'string'
        ? window.history.state.mazeMallReturnPath
        : null;
    const fallbackPath =
      mallReturnPathRef.current || stateReturnPath || (portal === 'vendor' ? '/business' : '/');
    setMallRoute({ open: false, storeSlug: null });
    mallReturnPathRef.current = null;
    if (window.location.pathname !== fallbackPath) {
      // Closing Mall is an explicit in-app destination, not a request to replay
      // whichever unrelated page happens to precede it in browser history.
      window.history.replaceState({}, '', fallbackPath);
    } else if (window.history.state?.mazeMallEntry) {
      window.history.replaceState({}, '', fallbackPath);
    }
  }, [portal]);

  const handleChangeConsumerLocation = useCallback((loc: ConsumerLocationPreference | null) => {
    setConsumerLocation(loc);
    const uid = sessionRef.current?.uid;
    if (uid) {
      saveConsumerLocation(uid, loc);
    }
  }, []);

  const updateCache = useCallback(
    (updater: (prev: AccountLocalCache) => AccountLocalCache) => {
      setCache((prev) => {
        const next = updater(prev);
        cacheRef.current = next;
        if (sessionRef.current?.uid) {
          saveAccountCache(sessionRef.current.uid, next);
        }
        return next;
      });
    },
    []
  );

  // Sync household data via Zero-Knowledge E2EE vault (with SHA-256 coalescing) or legacy delta fallback
  const syncNow = useCallback(
    async (silent = false) => {
      if (IS_BUSINESS_FLAVOR) return;
      const s = sessionRef.current;
      if (!s || syncingRef.current || !navigator.onLine) return;
      syncingRef.current = true;
      setSyncing(true);
      try {
        const snapshot = cacheRef.current;
        const dek = vaultDekRef.current;

        if (s.vault_envelope && dek) {
          // 1. Pull latest encrypted vault metadata/ciphertext from D1/KV (zero server crypto)
          const remote = await api.pullVault(s.token);
          let workingLocal = snapshot.local;
          let baseVersion = remote.exists ? remote.version : 1;

          if (remote.exists && remote.vault_ciphertext) {
            const shouldPullRemote =
              !lastPushedVaultHashRef.current || remote.version > vaultVersionRef.current;
            if (shouldPullRemote) {
              const remoteCompact = await decryptVaultState<Partial<HouseholdData>>(
                s.uid,
                remote.version,
                dek,
                remote.vault_ciphertext
              );
              const remoteHydrated = withStaticProducts(remoteCompact);
              const localDelta = diffChanges(snapshot.base, snapshot.local);
              if (localDelta.length > 0 && lastPushedVaultHashRef.current) {
                workingLocal = applyChanges(remoteHydrated, localDelta).data;
              } else {
                workingLocal = remoteHydrated;
              }
              const remoteHash = sha256PlaintextHex(stripStaticProducts(remoteHydrated));
              lastPushedVaultHashRef.current = remoteHash;
              vaultVersionRef.current = remote.version;
              setVaultVersion(remote.version);
              updateCache((cur) => ({
                ...cur,
                base: remoteHydrated,
                local: workingLocal,
                lastSynced: new Date().toISOString(),
              }));
            }
          }

          // 2. Client-side SHA-256 coalescing: skip D1 write if plaintext state is unchanged
          const compactToPush = stripStaticProducts(workingLocal);
          const nextHash = sha256PlaintextHex(compactToPush);
          const hasRemoteCiphertext = Boolean(remote.exists && remote.vault_ciphertext);

          if (!hasRemoteCiphertext || nextHash !== lastPushedVaultHashRef.current) {
            const targetVersion = !hasRemoteCiphertext ? 1 : baseVersion + 1;
            const ciphertext = await encryptVaultState(s.uid, targetVersion, dek, compactToPush);
            let pushRes = await api.pushVault(s.token, ciphertext, baseVersion);

            if (pushRes.conflict) {
              const latestHydrated = pushRes.vault_ciphertext
                ? withStaticProducts(
                    await decryptVaultState<Partial<HouseholdData>>(
                      s.uid,
                      pushRes.version,
                      dek,
                      pushRes.vault_ciphertext
                    )
                  )
                : workingLocal;
              const localChanges = diffChanges(snapshot.base, workingLocal);
              const mergedLocal = applyChanges(latestHydrated, localChanges).data;
              const mergedCompact = stripStaticProducts(mergedLocal);
              const retryVersion = pushRes.version + 1;
              const retryCipher = await encryptVaultState(s.uid, retryVersion, dek, mergedCompact);
              pushRes = await api.pushVault(s.token, retryCipher, pushRes.version);
              if (!pushRes.conflict) {
                workingLocal = mergedLocal;
                lastPushedVaultHashRef.current = sha256PlaintextHex(mergedCompact);
              }
            } else {
              lastPushedVaultHashRef.current = nextHash;
            }

            if (!pushRes.conflict) {
              vaultVersionRef.current = pushRes.version;
              setVaultVersion(pushRes.version);
              updateCache((cur) => ({
                ...cur,
                base: workingLocal,
                local: workingLocal,
                lastSynced: new Date().toISOString(),
              }));
            }
          }

          // Lightweight policy check only (0 plaintext household records sent)
          const polRes = await api.sync(s.token, [], snapshot.rev, snapshot.policies.updated || '');
          if (polRes.policies) {
            setPolicies(polRes.policies);
            updateCache((cur) => ({ ...cur, policies: polRes.policies || cur.policies }));
          }
          return;
        }

        // Legacy fallback when vault isn't unlocked yet or account hasn't initialized an E2EE envelope
        if (s.vault_envelope && !dek) {
          return;
        }

        const sentLocal = snapshot.local;
        const changes = diffChanges(snapshot.base, sentLocal);
        const res = await api.sync(
          s.token,
          changes,
          changes.length > 0 ? null : snapshot.rev,
          snapshot.policies.updated || ''
        );

        if (res.policies) {
          setPolicies(res.policies);
        }

        if (res.changed && res.data) {
          const remoteData = res.data;
          updateCache((cur) => {
            const merged = finishSync(cur.base, sentLocal, cur.local, remoteData, res.conflicts);
            const allConflicts = [...cur.conflicts];
            for (const c of res.conflicts) {
              if (!allConflicts.some((e) => e.kind === c.kind && e.key === c.key)) {
                allConflicts.push(c);
              }
            }
            return {
              ...cur,
              base: merged.base,
              local: merged.local,
              conflicts: allConflicts,
              rev: res.rev,
              lastSynced: new Date().toISOString(),
              policies: res.policies || cur.policies,
            };
          });
          if (res.conflicts.length > 0 && !silent) {
            notify(
              `${res.conflicts.length} sync conflict(s) found — resolve in Account Settings`,
              'err'
            );
          }
        } else {
          updateCache((cur) => ({
            ...cur,
            rev: res.rev,
            lastSynced: new Date().toISOString(),
            policies: res.policies || cur.policies,
          }));
        }
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 401) {
          lockAndWipeDek();
          setSession(null);
          notify('Session expired. Please sign in again.', 'err');
        } else if (!silent) {
          notify(
            err instanceof Error ? err.message : 'Sync paused — changes stay saved on this device',
            'err'
          );
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [lockAndWipeDek, notify, updateCache]
  );

  // Refresh community market prices, ads & public vendor prices
  const refreshMarket = useCallback(
    async (force = false) => {
      const s = sessionRef.current;
      if (!s || !navigator.onLine) return;
      try {
        const curRev = force ? null : cacheRef.current.marketRev;
        const [mktRes, venRes, evtRes] = await Promise.all([
          api.fetchMarket(s.token, curRev),
          api.fetchVendorMarket(s.token, force ? null : cacheRef.current.vendorRev),
          api.fetchEvents().catch(() => null),
        ]);
        if (evtRes?.events) {
          setEvents(evtRes.events);
        }
        if (mktRes.changed || venRes.changed) {
          updateCache((cur) => ({
            ...cur,
            ...(mktRes.changed
              ? {
                  marketRev: mktRes.rev,
                  marketPrices: mktRes.prices || [],
                  marketAds: mktRes.ads || [],
                }
              : {}),
            ...(venRes.changed
              ? {
                  vendorRev: venRes.rev,
                  vendorListings: venRes.listings || [],
                }
              : {}),
          }));
        }
      } catch {
        // Keep cached market prices offline
      }
    },
    [updateCache]
  );

  const refreshVendorMarketOnly = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || !navigator.onLine) return;
    try {
      const venRes = await api.fetchVendorMarket(s.token, null);
      if (venRes.changed) {
        updateCache((cur) => ({
          ...cur,
          vendorRev: venRes.rev,
          vendorListings: venRes.listings || [],
        }));
      }
    } catch {
      // ignore offline
    }
  }, [updateCache]);

  // Flush offline queued chat messages & fetch active thread (Support or Peer DM)
  const refreshChat = useCallback(
    async (targetThreadOverride?: string) => {
      const s = sessionRef.current;
      if (!s || !navigator.onLine) return;
      setChatLoading(true);
      try {
        const queuedMap = cacheRef.current.chatQueued;
        for (const [tidKey, qMsgs] of Object.entries(queuedMap)) {
          if (qMsgs && qMsgs.length > 0) {
            try {
              await api.sendMessages(
                s.token,
                qMsgs.map((m) => ({ id: m.id, body: m.body, created: m.created })),
                tidKey
              );
              updateCache((cur) => {
                const nextQ = { ...cur.chatQueued };
                delete nextQ[tidKey];
                return { ...cur, chatQueued: nextQ };
              });
            } catch (sendErr) {
              const errMsg = sendErr instanceof Error ? sendErr.message : '';
              const isPermanentReject =
                /not accepting direct message|only maze admin|not allowed|not found|invalid peer|must be 1 to/i.test(
                  errMsg
                );
              if (isPermanentReject) {
                updateCache((cur) => {
                  const nextQ = { ...cur.chatQueued };
                  delete nextQ[tidKey];
                  return { ...cur, chatQueued: nextQ };
                });
              }
            }
          }
        }

        const threadsRes = await api.listThreads(s.token).catch(() => ({ threads: [] as ChatThreadSummary[] }));
        const threads = threadsRes.threads || [];
        let chosenTid =
          targetThreadOverride ||
          activeThreadIdRef.current ||
          threads[0]?.thread_id ||
          (s.admin ? ANNOUNCEMENTS_THREAD_ID : s.uid);
        if (s.admin && chosenTid === s.uid) {
          chosenTid =
            threads.find((t) => t.kind === 'support' && t.unread > 0)?.thread_id ||
            threads.find((t) => t.kind === 'support')?.thread_id ||
            ANNOUNCEMENTS_THREAD_ID;
        }
        activeThreadIdRef.current = chosenTid;
        setActiveThreadId(chosenTid);

        const threadRes = await api.getThread(s.token, chosenTid);
        await api.markChatRead(s.token, chosenTid).catch(() => null);
        const markRes = await api.getChatMark(s.token).catch(() => ({ mark: '' }));

        if (chosenTid.startsWith('peer:') && !threads.some((t) => t.thread_id === chosenTid)) {
          const peerRes = threadRes as {
            username?: string;
            shop_name?: string;
            icon?: string;
            role?: 'consumer' | 'vendor' | 'admin';
          };
          const otherUid =
            chosenTid
              .slice(5)
              .split(':')
              .find((id) => id && id !== s.uid) || '';
          if (otherUid && (peerRes.username || peerRes.shop_name)) {
            setPendingPeerThreads((cur) => ({
              ...cur,
              [chosenTid]: {
                uid: otherUid,
                thread_id: chosenTid,
                username: peerRes.username || cur[chosenTid]?.username || 'member',
                kind: 'peer',
                unread: 0,
                last: cur[chosenTid]?.last || null,
                role: peerRes.role || cur[chosenTid]?.role || (peerRes.shop_name ? 'vendor' : 'consumer'),
                ...(peerRes.shop_name || cur[chosenTid]?.shop_name
                  ? { shop_name: peerRes.shop_name || cur[chosenTid]?.shop_name }
                  : {}),
                ...(peerRes.icon || cur[chosenTid]?.icon
                  ? { icon: peerRes.icon || cur[chosenTid]?.icon }
                  : {}),
              },
            }));
          }
        }

        updateCache((cur) => ({
          ...cur,
          chatThreads: threads,
          chatMessages: {
            ...cur.chatMessages,
            [chosenTid]: threadRes.messages || [],
          },
          chatMark: markRes.mark || cur.chatMark,
        }));
        setHasUnreadChat(threads.some((t) => t.thread_id !== chosenTid && t.unread > 0));
      } catch {
        // Offline / transient
      } finally {
        setChatLoading(false);
      }
    },
    [updateCache]
  );

  // Lightweight unread message mark check
  const pollChatMark = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || !navigator.onLine) return;
    try {
      const res = await api.getChatMark(s.token);
      if (!res.mark || res.mark === '0' || res.mark === '0:0' || res.mark === '0:0:0') {
        setHasUnreadChat(false);
        return;
      }
      if (res.mark !== cacheRef.current.chatMark) {
        if (chatOpenRef.current) {
          await refreshChat(activeThreadIdRef.current || undefined);
          return;
        }
        const threadsRes = await api.listThreads(s.token).catch(() => null);
        if (threadsRes?.threads) {
          setHasUnreadChat(threadsRes.threads.some((t) => t.unread > 0));
          updateCache((cur) => ({
            ...cur,
            chatThreads: threadsRes.threads,
            chatMark: res.mark,
          }));
        }
      }
    } catch {
      // ignore
    }
  }, [refreshChat, updateCache]);

  // Boot: verify Firebase connectivity, load policies + restore session from HttpOnly cookie
  useEffect(() => {
    let active = true;
    void testConnection();
    (async () => {
      try {
        const [polRes, evtRes] = await Promise.all([
          api.getPolicies().catch(() => null),
          api.fetchEvents().catch(() => null),
        ]);
        if (active && polRes?.policies) {
          setPolicies(polRes.policies);
        }
        if (active && evtRes?.events) {
          setEvents(evtRes.events);
        }
        const sess = await api.restoreSession().catch(() => null);
        if (active && sess?.uid) {
          const loaded = loadAccountCache(sess.uid);
          setCache(loaded);
          setConsumerLocation(loadConsumerLocation(sess.uid));
          setSession(sess);
          if (IS_BUSINESS_FLAVOR || sess.role === 'vendor') {
            setPortal('vendor');
          } else if (IS_CONSUMER_FLAVOR) {
            setPortal('consumer');
          }
          setActiveThreadId(sess.admin ? ANNOUNCEMENTS_THREAD_ID : sess.uid);
          if (sess.vault_envelope) {
            setShowVaultUnlock(true);
          }
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Initial sync after login / session restore
  useEffect(() => {
    if (!session) return;
    syncNow(true);
    refreshMarket(false);
    pollChatMark();
  }, [session, syncNow, refreshMarket, pollChatMark]);

  // 10-minute background data poll when visible & online
  useEffect(() => {
    if (!session) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        syncNow(true);
        refreshMarket(false);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [session, syncNow, refreshMarket]);

  // 90-second lightweight chat mark check + immediate refresh on tab return
  useEffect(() => {
    if (!session) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        pollChatMark();
      }
    }, CHAT_MARK_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        pollChatMark();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [session, pollChatMark]);

  // Sync immediately when device comes back online
  useEffect(() => {
    if (session && isOnline) {
      syncNow(true);
      refreshMarket(false);
    }
  }, [session, isOnline, syncNow, refreshMarket]);

  // Mutate local household data + schedule 3s debounced push
  const handleUpdateData = useCallback(
    (updater: (prev: HouseholdData) => HouseholdData) => {
      updateCache((cur) => ({
        ...cur,
        local: updater(cur.local),
      }));
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncNow(true);
      }, EDIT_DEBOUNCE_MS);
    },
    [syncNow, updateCache]
  );

  const handleAuthenticated = useCallback((sess: SessionInfo, _remember?: boolean, dek?: Uint8Array | null) => {
    const loaded = loadAccountCache(sess.uid);
    setCache(loaded);
    setConsumerLocation(loadConsumerLocation(sess.uid));
    setSession(sess);
    setActiveThreadId(sess.admin ? ANNOUNCEMENTS_THREAD_ID : sess.uid);
    setActiveTab('calendar');
    lastPushedVaultHashRef.current = '';
    if (dek) {
      vaultDekRef.current = dek;
      setVaultDek(dek);
      setVaultVersion(sess.vault_envelope?.version || 1);
      setShowVaultUnlock(false);
    } else if (sess.vault_envelope) {
      setShowVaultUnlock(true);
    }
    if (IS_BUSINESS_FLAVOR || sess.role === 'vendor') {
      setPortal('vendor');
    } else if (IS_CONSUMER_FLAVOR) {
      setPortal('consumer');
    }
  }, []);

  const handleShareMarketPrice = useCallback(
    async (payload: {
      product: string;
      brand?: string;
      barcode?: string;
      qty: number;
      unit: string;
      store: string;
      price: number;
      anonymous: boolean;
      date?: string;
      entry_type?: 'purchase' | 'subscription';
      county?: string;
      department?: string;
      image_url?: string;
    }) => {
      const s = sessionRef.current;
      if (!s) return;
      await api.shareMarketPrice(s.token, payload);
      await refreshMarket(true);
      notify(
        payload.anonymous
          ? 'Price shared anonymously to Community Market Prices'
          : 'Price shared with your username to Community Market Prices'
      );
    },
    [notify, refreshMarket]
  );

  const handleDeleteMarketPrice = useCallback(
    async (id: string, reason?: string) => {
      const s = sessionRef.current;
      if (!s) return;
      await api.deleteMarketPrice(s.token, id, reason);
      await refreshMarket(true);
      notify(reason ? 'Price removed and author notified' : 'Price listing deleted');
    },
    [notify, refreshMarket]
  );

  const handleUpdateMarketPrice = useCallback(
    async (payload: {
      id: string;
      product: string;
      brand?: string;
      qty: number;
      unit: string;
      store: string;
      price: number;
      anonymous: boolean;
      date?: string;
      image_url?: string;
    }) => {
      const s = sessionRef.current;
      if (!s) return;
      const res = await api.updateMarketPrice(s.token, payload);
      updateCache((cur) => ({
        ...cur,
        marketRev: res.rev,
        marketPrices: cur.marketPrices.map((p) => (p.id === res.entry.id ? res.entry : p)),
      }));
      await refreshMarket(true);
      notify('Market price listing updated');
    },
    [notify, refreshMarket, updateCache]
  );

  const handleReportMarketPrice = useCallback(
    async (id: string, reason: string) => {
      const s = sessionRef.current;
      if (!s) return;
      await api.reportMarketPrice(s.token, id, reason);
      notify('Report sent to Maze moderation');
    },
    [notify]
  );

  const handleOpenDirectChat = useCallback(
    (
      targetUid: string,
      targetUsername: string,
      topic?: string,
      meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
    ) => {
      const s = sessionRef.current;
      if (!s) return;
      if (!targetUid || targetUid === s.uid) {
        notify('This is your own listing');
        return;
      }
      const tid = canonicalPeerThreadId(s.uid, targetUid);
      const matchedVendor = cacheRef.current.vendorListings.find((v) => v.vendor_uid === targetUid);
      const resolvedShop = meta?.shop_name || matchedVendor?.shop_name;
      const resolvedIcon = meta?.icon || matchedVendor?.vendor_icon;
      const resolvedRole = meta?.role || (matchedVendor ? 'vendor' : 'consumer');
      setPendingPeerThreads((cur) => ({
        ...cur,
        [tid]: {
          uid: targetUid,
          thread_id: tid,
          username: targetUsername || matchedVendor?.vendor_username || 'vendor',
          kind: 'peer',
          unread: 0,
          last: cur[tid]?.last || null,
          role: resolvedRole,
          ...(resolvedShop ? { shop_name: resolvedShop } : {}),
          ...(resolvedIcon ? { icon: resolvedIcon } : {}),
        },
      }));
      setActiveThreadId(tid);
      setChatInitialTopic(topic || `Message to @${targetUsername}`);
      setChatOpen(true);
      refreshChat(tid);
    },
    [notify, refreshChat]
  );

  const handleGlobalSearchSelect = useCallback(
    (target: string) => {
      setGlobalSearchOpen(false);
      if (target.startsWith('consumer:')) {
        const tab = target.slice('consumer:'.length) as MainTab;
        if (IS_UNIFIED_FLAVOR) navigatePortal('consumer');
        selectMainTab(tab);
        return;
      }
      if (target.startsWith('business:erp:')) {
        const erpTab = target.slice('business:erp:'.length);
        if (IS_UNIFIED_FLAVOR) navigatePortal('vendor');
        setRequestedBusinessSearchTab((current) => ({
          tab: 'erp',
          erpTab,
          nonce: (current?.nonce || 0) + 1,
        }));
        return;
      }
      if (target.startsWith('business:')) {
        const tab = target.slice('business:'.length) as MazeBusinessTab;
        if (IS_UNIFIED_FLAVOR) navigatePortal('vendor');
        setRequestedBusinessSearchTab((current) => ({
          tab,
          nonce: (current?.nonce || 0) + 1,
        }));
        return;
      }

      switch (target) {
        case 'portal:consumer':
          navigatePortal('consumer');
          break;
        case 'portal:business':
          navigatePortal('vendor');
          break;
        case 'shared:mall':
          openMarketplaceMall(null);
          break;
        case 'shared:messages':
          setChatInitialTopic('');
          setChatOpen(true);
          refreshChat();
          break;
        case 'shared:account':
          setAccountModal({ open: true, tab: 'account' });
          break;
        case 'shared:help':
          setAccountModal({ open: true, tab: 'help' });
          break;
        case 'shared:downloads':
          openDownloads();
          break;
        case 'shared:permissions':
          setPermissionsModalOpen(true);
          break;
        default:
          break;
      }
    },
    [navigatePortal, selectMainTab, openMarketplaceMall, refreshChat, openDownloads]
  );

  const mergedChatThreads = useMemo(() => {
    const existingIds = new Set(cache.chatThreads.map((t) => t.thread_id));
    const extras = Object.values(pendingPeerThreads).filter((t) => !existingIds.has(t.thread_id));
    return extras.length > 0 ? [...extras, ...cache.chatThreads] : cache.chatThreads;
  }, [cache.chatThreads, pendingPeerThreads]);

  // Live poll open conversation every 12s on PC/mobile while chat modal is open
  useEffect(() => {
    if (!session || !chatOpen) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void pollChatMark();
      }
    }, 12_000);
    return () => window.clearInterval(id);
  }, [session, chatOpen, pollChatMark]);

  const handleSendChat = useCallback(
    async (body: string) => {
      const s = sessionRef.current;
      if (!s) return;
      const targetTid = activeThreadIdRef.current || (s.admin ? ANNOUNCEMENTS_THREAD_ID : s.uid);
      if (targetTid === ANNOUNCEMENTS_THREAD_ID && !s.admin) {
        const msgText = 'Only Maze Admin can post announcements';
        notify(msgText, 'err');
        throw new Error(msgText);
      }
      const isPeer = targetTid.startsWith('peer:');
      const isAnnouncement = targetTid === ANNOUNCEMENTS_THREAD_ID;

      const msg: ChatMessage = {
        id: makeId(),
        thread_id: targetTid,
        from: isAnnouncement ? 'admin' : isPeer ? s.uid : s.admin && targetTid !== s.uid ? 'admin' : 'user',
        sender_name: s.username,
        sender_icon: s.vendor_profile?.icon,
        sender_role: s.admin ? 'admin' : s.role,
        sender_shop_name: s.vendor_profile?.shop_name,
        body,
        created: new Date().toISOString(),
        received: new Date().toISOString(),
        delivered: null,
        read: null,
        queued: true,
      };

      const existingQueued = cacheRef.current.chatQueued[targetTid] || [];
      const batchToSend = [...existingQueued, msg];

      updateCache((cur) => ({
        ...cur,
        chatQueued: {
          ...cur.chatQueued,
          [targetTid]: [...(cur.chatQueued[targetTid] || []), msg],
        },
      }));

      setChatInitialTopic('');
      if (!navigator.onLine) {
        notify('Offline — message queued and will send when connected');
        return;
      }

      try {
        await api.sendMessages(
          s.token,
          batchToSend.map((m) => ({ id: m.id, body: m.body, created: m.created })),
          targetTid
        );
        updateCache((cur) => {
          const nextQ = { ...cur.chatQueued };
          delete nextQ[targetTid];
          const existingMsgs = cur.chatMessages[targetTid] || [];
          const seenIds = new Set(existingMsgs.map((m) => m.id));
          const sentNow = batchToSend
            .filter((m) => !seenIds.has(m.id))
            .map((m) => ({ ...m, queued: false }));
          return {
            ...cur,
            chatQueued: nextQ,
            chatMessages: {
              ...cur.chatMessages,
              [targetTid]: [...existingMsgs, ...sentNow],
            },
          };
        });
        await refreshChat(targetTid);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Failed to send message';
        const isPermanentReject =
          /not accepting direct message|only maze admin|not allowed|not found|invalid peer|must be 1 to/i.test(
            errMsg
          );
        if (isPermanentReject) {
          updateCache((cur) => {
            const nextList = (cur.chatQueued[targetTid] || []).filter((m) => m.id !== msg.id);
            const nextQ = { ...cur.chatQueued };
            if (nextList.length > 0) nextQ[targetTid] = nextList;
            else delete nextQ[targetTid];
            return { ...cur, chatQueued: nextQ };
          });
          notify(errMsg, 'err');
          throw new Error(errMsg);
        }
        notify('Network busy — message queued and will retry automatically');
      }
    },
    [notify, refreshChat, updateCache]
  );

  const pendingCount = useMemo(
    () => diffChanges(cache.base, cache.local).length,
    [cache.base, cache.local]
  );

  const basketTripCount = useMemo(
    () => cache.local.shopping_items.filter((item) => !item.picked).length,
    [cache.local.shopping_items]
  );

  if (showDownloads) {
    return (
      <DownloadsView
        policies={policies}
        isSignedIn={Boolean(session)}
        onBack={closeDownloads}
      />
    );
  }


  const mallExploreContent = session ? (
    <MarketPricesView
                prices={cache.marketPrices}
                vendorListings={cache.vendorListings}
                ads={cache.marketAds}
                events={events}
                token={session.token}
                userUid={session.uid}
                trips={cache.local.trips}
                products={cache.local.products}
                purchases={cache.local.purchases}
                plannerItems={cache.local.shopping_items}
                username={session.username}
                isAdmin={session.admin}
                consumerLocation={consumerLocation}
                onChangeConsumerLocation={handleChangeConsumerLocation}
                onOpenPlanner={() => {
                  if (mallRoute.open) closeMarketplaceMall();
                  selectMainTab('planner');
                }}
                onEventsUpdated={setEvents}
                onAddToTrip={(tripId, item) => {
                  const currentTrips = cacheRef.current.local.trips;
                  const existingTarget = tripId
                    ? currentTrips.find((t) => t.id === tripId) || null
                    : currentTrips.find((t) => !t.done) || null;
                  const originCounty = consumerLocation?.county || 'Nairobi';
                  const originTown =
                    consumerLocation?.town || townsForCounty(originCounty)[0] || 'Nairobi CBD';
                  const destCounty = item.destination_county || originCounty;
                  const destTown =
                    item.destination_town ||
                    townsForCounty(destCounty)[0] ||
                    originTown;
                  const fareEstimate = estimateKenyaCorridorFare({
                    originCounty,
                    originTown,
                    destinationCounty: destCounty,
                    destinationTown: destTown,
                    mode: 'matatu',
                  });
                  const estFare = fareEstimate.oneWayFareKes;
                  const newTripId = makeId();
                  const newTitle = item.preferred_shop
                    ? `Trip · ${item.preferred_shop}`
                    : `Shopping Run · ${destTown}`;

                  const feedbackMsg = existingTarget
                    ? `Added "${item.product}" to "${existingTarget.title}"`
                    : `Added "${item.product}" to new trip "${newTitle}"${estFare > 0 ? ` (est. fare KES ${estFare.toLocaleString()})` : ''}`;

                  handleUpdateData((prev) => {
                    const matchedTrip = tripId
                      ? prev.trips.find((t) => t.id === tripId) || null
                      : prev.trips.find((t) => !t.done) || null;
                    const createdTrip = matchedTrip
                      ? null
                      : {
                          id: newTripId,
                          title: newTitle,
                          date: new Date().toISOString().slice(0, 10),
                          notes: 'Created via 1-Click Marketplace Add',
                          done: false,
                          by: session.username,
                          origin_county: originCounty,
                          origin_town: originTown,
                          destination_county: destCounty,
                          destination_town: destTown,
                          transport_mode: fareEstimate.mode,
                          est_fare_kes: estFare,
                          round_trip: true,
                        };
                    const resolvedTrip = matchedTrip || createdTrip!;
                    const nextTrips = createdTrip ? [createdTrip, ...prev.trips] : prev.trips;
                    const resolvedImageUrl = resolveProductThumbnailUrl({
                      product: item.product,
                      brand: item.brand,
                      unit: item.unit,
                      imageUrl: item.image_url,
                      vendorListingId: item.vendor_listing_id,
                      vendorListings: cacheRef.current.vendorListings,
                      products: prev.products,
                      marketPrices: cacheRef.current.marketPrices,
                      purchases: prev.purchases,
                    });

                    return {
                      ...prev,
                      trips: nextTrips,
                      shopping_items: [
                        ...prev.shopping_items,
                        {
                          id: makeId(),
                          product: item.product,
                          ...(item.brand ? { brand: item.brand } : {}),
                          qty: Math.max(1, item.qty || 1),
                          unit: item.unit || 'unit(s)',
                          est_price: Math.max(0, item.est_price || 0),
                          trip_id: resolvedTrip.id,
                          picked: false,
                          by: session.username,
                          ...(item.preferred_shop ? { preferred_shop: item.preferred_shop } : {}),
                          ...(item.vendor_listing_id ? { vendor_listing_id: item.vendor_listing_id } : {}),
                          ...(item.specs_note ? { specs_note: item.specs_note } : {}),
                          ...(resolvedImageUrl ? { image_url: resolvedImageUrl } : {}),
                        },
                      ],
                    };
                  });
                  notify(feedbackMsg);
                }}
                onSharePrice={handleShareMarketPrice}
                onUpdatePrice={handleUpdateMarketPrice}
                onDeletePrice={handleDeleteMarketPrice}
                onReportPrice={handleReportMarketPrice}
                onMessageUser={handleOpenDirectChat}
                onSaveAd={async (ad) => {
                  const res = await api.adminSaveAd(session.token, ad);
                  updateCache((cur) => ({
                    ...cur,
                    marketRev: res.rev,
                    marketAds: res.ads,
                  }));
                  notify('Sponsored promotion saved');
                }}
                onToggleAd={async (id) => {
                  const res = await api.adminToggleAd(session.token, id);
                  updateCache((cur) => ({
                    ...cur,
                    marketRev: res.rev,
                    marketAds: res.ads,
                  }));
                }}
                onModerateAd={async (id, status) => {
                  const res = await api.adminModerateAd(session.token, id, status);
                  updateCache((cur) => ({
                    ...cur,
                    marketRev: res.rev,
                    marketAds: res.ads,
                  }));
                  notify(`Promotion updated (${status})`);
                }}
                onDeleteAd={async (id) => {
                  const res = await api.adminDeleteAd(session.token, id);
                  updateCache((cur) => ({
                    ...cur,
                    marketRev: res.rev,
                    marketAds: res.ads,
                  }));
                  notify('Sponsored promotion deleted');
                }}
              />
  ) : (
    <section className="mx-auto max-w-3xl rounded-[20px] border border-[#E5E5E7] bg-white p-6 text-center dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
      <h2 className="text-lg font-bold text-[#141414] dark:text-white">Market Prices</h2>
      <p className="mt-2 text-sm text-[#7A7A7E] dark:text-[#B4B4BA]">Sign in to compare community prices, save alerts and manage market listings.</p>
    </section>
  );

  if (mallRoute.open) {
    return (
      <React.Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-[var(--maze-canvas)] text-sm font-medium text-[var(--maze-text-muted)]">
            Loading Maze® Mall...
          </div>
        }
      >
        <MarketplaceMallView
          initialStoreSlug={mallRoute.storeSlug}
          defaultShopperName={session?.username || ''}
          defaultShopperPhone={session?.phone_number || ''}
          isSignedIn={Boolean(session)}
          sessionToken={session?.token || null}
          shopperUsername={session?.username || ''}
          onNavigateStore={(slug) => openMarketplaceMall(slug)}
          onBack={closeMarketplaceMall}
          onOpenLogin={() => {
            if (!session) {
              closeMarketplaceMall();
            } else {
              closeMarketplaceMall();
              setAccountModal({ open: true, tab: 'account' });
            }
          }}
          onOpenDownloads={openDownloads}
          exploreContent={mallExploreContent}
          initialTab={mallInitialTab}
          onOpenChats={() => {
            if (!session) {
              closeMarketplaceMall();
              return;
            }
            mallChatReturnRef.current = true;
            setMallRoute({ open: false, storeSlug: null });
            setChatInitialTopic('');
            setChatOpen(true);
            refreshChat();
          }}
          onMessageStore={(listing) => {
            if (!session) {
              closeMarketplaceMall();
              notify('Sign in to send a direct encrypted message to this store.');
              return;
            }
            mallChatReturnRef.current = true;
            setMallRoute({ open: false, storeSlug: null });
            handleOpenDirectChat(
              listing.vendor_uid,
              listing.vendor_username || listing.shop_name,
              `Inquiry: ${listing.product} (${listing.shop_name})`,
              {
                shop_name: listing.shop_name,
                icon: listing.vendor_icon,
                role: 'vendor',
              }
            );
          }}
          onNotify={notify}
        />
      </React.Suspense>
    );
  }

  if (booting) {
    const isVendorBoot = portal === 'vendor';
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F6F4]">
        <div className="text-center space-y-2.5">
          <img
            src={isVendorBoot ? '/business-icon.png' : '/icon.png'}
            alt={isVendorBoot ? 'Maze® Business' : 'Maze®'}
            className="w-14 h-14 rounded-[8px] mx-auto border border-[#E5E7EB] object-cover bg-[#FFFFFF]"
            referrerPolicy="no-referrer"
          />
          <p className="text-sm font-semibold text-[#111827]">
            {isVendorBoot ? 'Loading Maze® Business...' : 'Loading Maze®...'}
          </p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthScreen
        portal={portal}
        onSwitchPortal={IS_UNIFIED_FLAVOR ? navigatePortal : undefined}
        onAuthenticated={handleAuthenticated}
        initialPolicies={policies}
        onOpenDownloads={openDownloads}
        onOpenMall={!IS_BUSINESS_FLAVOR ? () => openMarketplaceMall(null) : undefined}
      />
    );
  }

  const currentThreadId = activeThreadId || (session.admin ? ANNOUNCEMENTS_THREAD_ID : session.uid);
  const hasNewUpdate = isNewerVersion(policies.latest_android_version, APP_VERSION);

  const DESKTOP_PRIMARY_TABS: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    { id: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'planner', label: 'Planner', icon: <ShoppingCart className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'purchases', label: 'Purchases', icon: <Receipt className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'finance', label: 'Finance', icon: <Wallet className="w-4 h-4" strokeWidth={1.75} /> },
  ];

  const moreDropdownActive =
    desktopMoreOpen || activeTab === 'prices' || activeTab === 'summary' || activeTab === 'more';
  // A business account is not a household account: only the platform admin can move between the two.
  const canSwitchPortals = IS_UNIFIED_FLAVOR && Boolean(session?.admin);
  const businessAccountGateActive =
    portal === 'vendor' &&
    Boolean(session) &&
    session.role !== 'vendor' &&
    !session.admin;
  const availableSearchPortals: readonly MazeSearchPortal[] =
    portal === 'vendor'
      ? businessAccountGateActive
        ? ['shared']
        : [businessSearchAccess, 'shared', ...(canSwitchPortals ? ['cross-portal' as const] : [])]
      : ['consumer', 'shared', ...(canSwitchPortals ? ['cross-portal' as const] : [])];

  // Public business page (/b/<slug>): no sign-in needed, shows only what the business publishes.
  const publicSlug = typeof window !== 'undefined' ? parsePublicBusinessSlug(window.location.pathname) : null;
  if (publicSlug) return <PublicBusinessPage slug={publicSlug} />;

  return (
    <>
      {portal === 'vendor' ? (
        <React.Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#F6F6F4]">
              <div className="text-center space-y-2">
                <img
                  src="/business-icon.png"
                  alt="Maze® Business"
                  className="w-12 h-12 rounded-[8px] mx-auto border border-[#E5E7EB] object-cover bg-[#FFFFFF]"
                  referrerPolicy="no-referrer"
                />
                <p className="text-sm font-semibold text-[#111827]">Loading Maze® Business...</p>
              </div>
            </div>
          }
        >
          {businessAccountGateActive ? (
            <BusinessAccountGate
              session={session}
              onSignOut={async () => {
                const uid = session.uid;
                await api.signOut(session.token).catch(() => null);
                await firebaseSignOut();
                await clearDecryptedFileCacheForUser(uid).catch(() => undefined);
                lockAndWipeDek();
                setConsumerLocation(null);
                setSession(null);
                setAccountModal({ open: false, tab: 'account' });
              }}
            />
          ) : session.signin_only ? (
            <StaffDeviceGate
              session={session}
              onSignedIn={async () => {
                try {
                  // Restore the exact session that just completed company sign-in; do not
                  // let an older token in local storage override its session cookie.
                  const next = await api.restoreSession(session.token);
                  if (next.uid !== session.uid || next.signin_only) {
                    throw new Error('Company sign-in session could not be restored.');
                  }
                  setSession(next);
                } catch {
                  notify('Could not open the business dashboard. Try again.', 'err');
                }
              }}
              onSignOut={async () => {
                const uid = session.uid;
                await api.signOut(session.token).catch(() => null);
                await firebaseSignOut();
                await clearDecryptedFileCacheForUser(uid).catch(() => undefined);
                lockAndWipeDek();
                setConsumerLocation(null);
                setSession(null);
                setAccountModal({ open: false, tab: 'account' });
              }}
            />
          ) : (
            <BusinessApp
              session={session}
              householdData={cache.local}
              marketPrices={cache.marketPrices}
              vendorListings={cache.vendorListings}
              ads={cache.marketAds}
              unreadChat={hasUnreadChat}
              isOnline={isOnline}
              mediaStorageMode={policies.storage_mode || 'd1_inline_webp'}
              onSwitchToHousehold={canSwitchPortals ? () => navigatePortal('consumer') : undefined}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              requestedSearchTab={requestedBusinessSearchTab}
              onBusinessSearchTabHandled={(nonce) =>
                setRequestedBusinessSearchTab((current) =>
                  current?.nonce === nonce ? null : current
                )
              }
              onBusinessSearchAccessChange={setBusinessSearchAccess}
              onUpdateSessionProfile={(next) =>
                setSession((cur) => (cur ? { ...cur, ...next } : cur))
              }
              onRefreshVendorMarket={refreshVendorMarketOnly}
              onOpenChat={(target) => {
                if (target) {
                  handleOpenDirectChat(target.uid, target.username, target.topic);
                } else {
                  setChatInitialTopic('');
                  setChatOpen(true);
                  refreshChat();
                }
              }}
              onOpenAccount={(tab) => setAccountModal({ open: true, tab: tab || 'account' })}
              onNotify={notify}
            />
          )}
        </React.Suspense>
      ) : (
        <div className="warm-bento-canvas min-h-screen text-[#141414] dark:text-[#F5F5F7] flex flex-col pb-8">
          {/* Adaptive Floating Top Bar — Direct Functional Buttons across all viewports */}
          <FloatingNav spacerClassName="h-[124px] lg:h-[68px]">
            <div className="maze-container px-2.5 sm:px-6 h-14 flex items-center justify-between gap-2">
              {/* Brand Left */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => selectMainTab('calendar')}
                  className="flex items-center gap-2 text-left focus:outline-none"
                >
                  <img
                    src="/icon.png"
                    alt="Maze®"
                    className="w-9 h-9 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] object-contain shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <div className="min-w-0">
                    <span className="text-sm sm:text-base font-extrabold tracking-tight text-[#141414] dark:text-white whitespace-nowrap block leading-tight">
                      Maze<span className="text-[#BE123C] dark:text-[#FDA4AF]">®</span>
                    </span>
                    <span className="hidden xl:block text-[10px] font-medium text-[#4A4A4E] dark:text-[#D4D4D8] leading-none whitespace-nowrap">
                      Nyumba Yangu
                    </span>
                  </div>
                </button>
              </div>

              {/* Desktop Primary Nav (>= 1024px): Calendar, Planner, Purchases, Finance, Mall, Business, More */}
              <nav
                className="hidden lg:flex flex-none items-center gap-1 whitespace-nowrap"
                aria-label="Primary navigation"
              >
                {DESKTOP_PRIMARY_TABS.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectMainTab(item.id)}
                      className={`inline-flex shrink-0 items-center gap-1.5 px-2 lg:px-2.5 xl:px-3 py-1.5 rounded-xl text-xs lg:text-sm font-semibold whitespace-nowrap [word-break:keep-all] transition-colors ${
                        active
                          ? 'maze-oled-button bg-[#141414] text-white dark:bg-[#141414] dark:text-white'
                          : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] hover:text-[#141414] dark:hover:text-white'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                      {item.id === 'planner' && basketTripCount > 0 && (
                        <span
                          className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                            active
                              ? 'bg-white/20 text-white dark:bg-black/15 dark:text-black'
                              : 'bg-[#FFE4E6] text-[#BE123C]'
                          }`}
                        >
                          {basketTripCount}
                        </span>
                      )}
                    </button>
                  );
                })}

                {!IS_BUSINESS_FLAVOR && (
                  <ActionButton
                    type="button"
                    hint="Browse stores and listings in Maze Mall."
                    onClick={() => openMarketplaceMall(null)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs lg:text-sm font-semibold text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] hover:text-[#141414] dark:hover:text-white whitespace-nowrap transition-colors"
                  >
                    <ShoppingBag className="w-4 h-4 text-[#141414] dark:text-white" strokeWidth={1.75} />
                    <span>Mall</span>
                  </ActionButton>
                )}

                {canSwitchPortals && (
                  <ActionButton
                    type="button"
                    hint="Switch to the Maze Business merchant portal."
                    onClick={() => navigatePortal('vendor')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs lg:text-sm font-semibold text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] hover:text-[#141414] dark:hover:text-white whitespace-nowrap transition-colors"
                  >
                    <Briefcase className="w-4 h-4 text-[#0F5132] dark:text-[#86EFAC]" strokeWidth={1.75} />
                    <span>Business</span>
                  </ActionButton>
                )}

                {/* Desktop More ▾ Dropdown */}
                <div className="relative" ref={moreMenuRef}>
                  <ActionButton
                    type="button"
                    hint="Open more consumer tools, reports, and settings."
                    onClick={() => setDesktopMoreOpen((prev) => !prev)}
                    aria-expanded={desktopMoreOpen}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs lg:text-sm font-semibold whitespace-nowrap transition-colors ${
                      moreDropdownActive
                        ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                        : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] hover:text-[#141414] dark:hover:text-white'
                    }`}
                  >
                    <span>
                      {activeTab === 'prices'
                        ? 'Prices'
                        : activeTab === 'summary'
                          ? 'Summary'
                          : 'More'}
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${desktopMoreOpen ? 'rotate-180' : ''}`} />
                  </ActionButton>

                  {desktopMoreOpen && (
                    <div className="absolute right-0 mt-1.5 w-56 rounded-2xl bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] py-1.5 z-50">
                      <ActionButton
                        type="button"
                        hint="Compare live market prices across stores."
                        onClick={() => selectMainTab('prices')}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                          activeTab === 'prices'
                            ? 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white'
                            : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                        }`}
                      >
                        <Store className="w-4 h-4 shrink-0" />
                        <span>Market Prices</span>
                      </ActionButton>
                      <ActionButton
                        type="button"
                        hint="View spending summaries and financial reports."
                        onClick={() => selectMainTab('summary')}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                          activeTab === 'summary'
                            ? 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white'
                            : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                        }`}
                      >
                        <BarChart3 className="w-4 h-4 shrink-0" />
                        <span>Summary &amp; Reports</span>
                      </ActionButton>
                      <ActionButton
                        type="button"
                        hint="Open household shortcuts and utility tools."
                        onClick={() => selectMainTab('more')}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                          activeTab === 'more'
                            ? 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white'
                            : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                        }`}
                      >
                        <LayoutGrid className="w-4 h-4 shrink-0" />
                        <span>Shortcuts &amp; Tools</span>
                      </ActionButton>
                      <div className="my-1 border-t border-[#E5E5E7] dark:border-[#2C2C2E]" />
                      <ActionButton
                        type="button"
                        hint="Review and manage app permissions."
                        onClick={() => {
                          setDesktopMoreOpen(false);
                          setPermissionsModalOpen(true);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] flex items-center gap-2.5"
                      >
                        <Shield className="w-4 h-4 shrink-0" />
                        <span>Permissions</span>
                      </ActionButton>
                      <ActionButton
                        type="button"
                        hint="Download Maze desktop and mobile apps."
                        onClick={() => {
                          setDesktopMoreOpen(false);
                          openDownloads();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] flex items-center gap-2.5"
                      >
                        <Download className="w-4 h-4 shrink-0" />
                        <span>Get Apps</span>
                      </ActionButton>
                      <ActionButton
                        type="button"
                        hint="Open Maze help guides and support."
                        onClick={() => {
                          setDesktopMoreOpen(false);
                          setAccountModal({ open: true, tab: 'help' });
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] flex items-center gap-2.5"
                      >
                        <HelpCircle className="w-4 h-4 shrink-0" />
                        <span>Help &amp; Guides</span>
                      </ActionButton>
                      {session.admin && (
                        <ActionButton
                          type="button"
                          hint="Open the executive admin console."
                          onClick={() => {
                            setDesktopMoreOpen(false);
                            setAccountModal({ open: true, tab: 'admin' });
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#0F5132] dark:text-[#86EFAC] hover:bg-[#F0F0F2] dark:hover:bg-[#141414] flex items-center gap-2.5"
                        >
                          <Shield className="w-4 h-4 shrink-0" />
                          <span>Admin Console</span>
                        </ActionButton>
                      )}
                    </div>
                  )}
                </div>
              </nav>

              {/* Right Utility Strip: Search, Quick Mall (mobile), Sync, Messages, Account */}
              <div className="flex items-center gap-1.5 shrink-0">
                <ActionButton
                  type="button"
                  hint="Search across Maze products, stores, and tools."
                  shortcut="Ctrl+K"
                  onClick={() => setGlobalSearchOpen(true)}
                  aria-label="Search Maze"
                  title="Search Maze (Ctrl+K)"
                  data-maze-tooltip="Search Maze · Ctrl+K"
                  className="maze-tooltip-trigger inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white transition-colors hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414]"
                >
                  <Search className="h-4 w-4" strokeWidth={1.9} />
                </ActionButton>
                {!isOnline && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#BE123C] bg-[#FFE4E6] rounded-xl">
                    <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="hidden xl:inline">Offline</span>
                  </span>
                )}

                {!IS_BUSINESS_FLAVOR && (
                  <ActionButton
                    type="button"
                    hint="Browse stores and listings in Maze Mall."
                    onClick={() => openMarketplaceMall(null)}
                    aria-label="Open Mall"
                    className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white text-xs font-semibold hover:opacity-85 transition-colors"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
                    <span>Mall</span>
                  </ActionButton>
                )}

                {/* Sync button */}
                <ActionButton
                  type="button"
                  hint="Sync pending offline changes and refresh market data."
                  onClick={() => {
                    syncNow(false);
                    refreshMarket(false);
                  }}
                  disabled={syncing || !isOnline}
                  aria-label={syncing ? 'Syncing' : pendingCount > 0 ? `Sync (${pendingCount})` : 'Synced'}
                  title={syncing ? 'Syncing...' : pendingCount > 0 ? `Sync (${pendingCount} pending)` : 'Cloud Synced — Click to refresh'}
                  className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold disabled:opacity-50 transition-colors tabular-nums ${
                    pendingCount > 0
                      ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] dark:bg-[#1F1209] dark:border-amber-800 dark:text-amber-300'
                      : 'border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-[#86EFAC]'
                  }`}
                >
                  {syncing ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#0F5132] dark:text-[#86EFAC]" strokeWidth={1.75} />
                  )}
                  <span className="hidden xl:inline">
                    {syncing ? 'Syncing' : pendingCount > 0 ? `Sync (${pendingCount})` : 'Synced'}
                  </span>
                </ActionButton>

                <button
                  type="button"
                  onClick={() => {
                    setChatInitialTopic('');
                    setChatOpen(true);
                    refreshChat();
                  }}
                  aria-label="Messages"
                  title="Messages & Support"
                  className="relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white hover:opacity-85 transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span className="hidden xl:inline">Messages</span>
                  {hasUnreadChat && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#15803D] text-white text-[10px] font-bold leading-none" aria-label="Unread messages">
                      New
                    </span>
                  )}
                </button>

                {!isInstalled && isInstallable && (
                  <button
                    type="button"
                    onClick={install}
                    aria-label="Install App"
                    title="Install Maze® App"
                    className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white hover:opacity-85 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="hidden 2xl:inline">Install App</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setAccountModal({ open: true, tab: 'account' })}
                  title={session.admin ? 'Admin & Account Settings' : 'Account Settings'}
                  aria-label="Account Settings"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#141414] text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 transition-colors shrink-0"
                >
                  {session.admin ? (
                    <Shield className="w-3.5 h-3.5 text-[#86EFAC] dark:text-[#0F5132] shrink-0" strokeWidth={1.75} />
                  ) : (
                    <User className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  )}
                  <span className="hidden sm:inline-block max-w-[78px] overflow-hidden text-ellipsis whitespace-nowrap">{session.username}</span>
                </button>
              </div>
            </div>

            {/* Direct Functional Navigation Strip (< 1024px): Calendar, Planner, Purchases, Finance, More (no hamburger menu) */}
            <nav
              aria-label="Primary sections"
              className="lg:hidden border-t border-[#E5E5E7] dark:border-[#2C2C2E] bg-black/[0.03] dark:bg-white/[0.04] rounded-b-2xl px-2 py-1.5"
            >
              <div className="maze-container grid grid-cols-5 gap-1">
                {[
                  { id: 'calendar' as MainTab, label: 'Calendar', icon: <CalendarDays className="w-4 h-4 shrink-0" /> },
                  { id: 'planner' as MainTab, label: 'Planner', icon: <ShoppingCart className="w-4 h-4 shrink-0" />, badge: basketTripCount },
                  { id: 'purchases' as MainTab, label: 'Purchases', icon: <Receipt className="w-4 h-4 shrink-0" /> },
                  { id: 'finance' as MainTab, label: 'Finance', icon: <Wallet className="w-4 h-4 shrink-0" /> },
                  { id: 'more' as MainTab, label: 'More', icon: <LayoutGrid className="w-4 h-4 shrink-0" /> },
                ].map((item) => {
                  const active =
                    activeTab === item.id ||
                    (item.id === 'more' && (activeTab === 'prices' || activeTab === 'summary'));
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectMainTab(item.id)}
                      className={`relative flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-1 py-1.5 rounded-xl text-[10px] sm:text-xs font-semibold min-h-[42px] transition-colors ${
                        active
                          ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                          : 'text-[#4A4A4E] dark:text-[#D4D4D8] hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                      }`}
                    >
                      {item.icon}
                      <span className="truncate max-w-full">{item.label}</span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span
                          className={`absolute top-1 right-1 sm:static px-1 rounded-full text-[9px] font-bold tabular-nums leading-tight ${
                            active
                              ? 'bg-[#15803D] text-white'
                              : 'bg-[#FFE4E6] text-[#BE123C]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>
          </FloatingNav>

          {/* Platform-Neutral Update Notice */}
          {hasNewUpdate && (
            <div className="bg-[#EFF6FF] border-b border-[#BFDBFE] px-4 py-2 text-xs text-[#0F172A]">
              <div className="maze-container flex flex-wrap items-center justify-between gap-2">
                <span>
                  New update ready (<strong>v{policies.latest_android_version}</strong>)
                </span>
                {isBuiltinReleasePortalUrl(policies.android_download_url) ? (
                  <button
                    type="button"
                    onClick={openDownloads}
                    className="font-semibold text-[#1D4ED8] hover:underline"
                  >
                    Download
                  </button>
                ) : (
                  <a
                    href={resolveLiveDownloadUrl(policies.android_download_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#1D4ED8] hover:underline"
                  >
                    Download
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Main Content */}
          <main className="maze-container px-3 sm:px-6 pt-5 flex-1">
            {activeTab === 'calendar' && (
              <CalendarView
                data={cache.local}
                username={session.username}
                readOnly={false}
                events={events}
                vendorListings={cache.vendorListings}
                marketPrices={cache.marketPrices}
                token={session.token}
                userUid={session.uid}
                userAdmin={session.admin}
                resetSignal={calendarResetSeq}
                onEventsUpdated={setEvents}
                onUpdateData={handleUpdateData}
                onQuickAddShopping={(productName, brand, imageUrl) => {
                  handleUpdateData((prev) => {
                    const resolvedImageUrl = resolveProductThumbnailUrl({
                      product: productName,
                      brand,
                      imageUrl,
                      vendorListings: cacheRef.current.vendorListings,
                      products: prev.products,
                      marketPrices: cacheRef.current.marketPrices,
                      purchases: prev.purchases,
                    });
                    return {
                      ...prev,
                      shopping_items: [
                        ...prev.shopping_items,
                        {
                          id: makeId(),
                          product: productName,
                          ...(brand ? { brand } : {}),
                          ...(resolvedImageUrl ? { image_url: resolvedImageUrl } : {}),
                          qty: 1,
                          unit: 'unit(s)',
                          est_price: 0,
                          trip_id: null,
                          picked: false,
                          by: session.username,
                        },
                      ],
                    };
                  });
                  notify(`Added "${productName}" to Planner checklist`);
                }}
                onShareMarketPrice={handleShareMarketPrice}
              />
            )}

            {activeTab === 'purchases' && (
              <PurchasesView
                data={cache.local}
                username={session.username}
                readOnly={false}
                vendorListings={cache.vendorListings}
                marketPrices={cache.marketPrices}
                prefill={purchasePrefill}
                onClearPrefill={() => setPurchasePrefill(null)}
                onUpdateData={handleUpdateData}
                onShareMarketPrice={handleShareMarketPrice}
              />
            )}

            {activeTab === 'planner' && (
              <PlannerView
                data={cache.local}
                username={session.username}
                readOnly={false}
                vendorListings={cache.vendorListings}
                marketPrices={cache.marketPrices}
                events={events}
                token={session.token}
                userUid={session.uid}
                userAdmin={session.admin}
                consumerLocation={consumerLocation}
                onEventsUpdated={setEvents}
                onMessageUser={handleOpenDirectChat}
                onUpdateData={handleUpdateData}
                onNotify={(msg) => notify(msg)}
                onShareMarketPrice={handleShareMarketPrice}
              />
            )}

            {activeTab === 'summary' && (
              <SummaryView
                data={cache.local}
                username={session.username}
                ads={cache.marketAds}
                vendorListings={cache.vendorListings}
                marketPrices={cache.marketPrices}
                onMessageUser={handleOpenDirectChat}
                onNotify={(msg) => notify(msg)}
              />
            )}

            {activeTab === 'finance' && (
              <React.Suspense
                fallback={
                  <div className="bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[var(--maze-text-muted)] rounded-lg p-6 text-xs font-medium">
                    Loading Personal Finance module...
                  </div>
                }
              >
                <PersonalFinanceConsole
                  session={session}
                  householdData={cache.local}
                  onNotify={(msg) => notify(msg)}
                />
              </React.Suspense>
            )}

            {activeTab === 'prices' && mallExploreContent}

            {activeTab === 'more' && (
              <div className="space-y-4 sm:space-y-5">
                {/* Crisp Profile Header */}
                <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 sm:p-5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center text-sm font-mono font-bold shrink-0">
                      {session.username.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className="text-base font-bold text-[#0F172A] truncate">
                          {session.username}
                        </h2>
                        {pendingCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] font-mono font-semibold shrink-0">
                            {pendingCount} pending
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#64748B] mt-0.5 truncate">
                        {session.admin
                          ? 'Administrator'
                          : session.role === 'vendor'
                            ? 'Business'
                            : 'Household'}
                        {session.email ? ` · ${session.email}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccountModal({ open: true, tab: 'account' })}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold min-h-[38px] shrink-0 transition-colors"
                  >
                    Settings
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Portals & Reports — 2-Column Mobile Grid */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    Shortcuts
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                    {canSwitchPortals && (
                      <button
                        type="button"
                        onClick={() => navigatePortal('vendor')}
                        className="rounded-[8px] bg-[#FFFFFF] border border-[#A7F3D0] hover:border-[#0F5132] p-3.5 flex flex-col items-start justify-between gap-2.5 text-left min-h-[96px] transition-colors"
                      >
                        <div className="w-9 h-9 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center shrink-0">
                          <img
                            src="/business-icon.png"
                            alt="Maze Business"
                            className="w-6 h-6 object-contain"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                        <div className="min-w-0 w-full">
                          <p className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
                            Maze® Business
                          </p>
                          <p className="text-[11px] text-[#64748B] truncate">
                            POS, stock &amp; ERP
                          </p>
                        </div>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openMarketplaceMall(null, 'explore')}
                      className="rounded-2xl bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] hover:border-[#141414] dark:hover:border-white p-3.5 flex flex-col items-start justify-between gap-2.5 text-left min-h-[96px] transition-colors"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white flex items-center justify-center shrink-0">
                        <Store className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs sm:text-sm font-bold text-[#141414] dark:text-white truncate">
                          Market Prices
                        </p>
                        <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                          Compare community deals
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => openMarketplaceMall(null)}
                      className="rounded-2xl bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] hover:border-[#141414] dark:hover:border-white p-3.5 flex flex-col items-start justify-between gap-2.5 text-left min-h-[96px] transition-colors"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#FFE4E6] text-[#BE123C] flex items-center justify-center shrink-0">
                        <ShoppingBag className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs sm:text-sm font-bold text-[#141414] dark:text-white truncate">
                          Maze® Mall
                        </p>
                        <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                          Shop stores &amp; deals
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectMainTab('finance')}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start justify-between gap-2.5 text-left min-h-[96px] transition-colors"
                    >
                      <div className="w-9 h-9 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center shrink-0">
                        <Wallet className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
                          Personal Finance
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate">
                          Wallets, budgets, goals &amp; debts
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectMainTab('summary')}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start justify-between gap-2.5 text-left min-h-[96px] transition-colors"
                    >
                      <div className="w-9 h-9 rounded-[6px] bg-[#F5F5F4] border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center shrink-0">
                        <BarChart3 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
                          Reports &amp; PDFs
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate">
                          Monthly spend summary
                        </p>
                      </div>
                    </button>
                  </div>
                </section>

                {/* Account & Support — 2-Column Mobile Grid */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    Account &amp; Tools
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        syncNow(false);
                        refreshMarket(true);
                      }}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center">
                        <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">Sync Now</p>
                        <p className="text-[11px] text-[#64748B] truncate">Refresh prices</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setChatInitialTopic('');
                        setChatOpen(true);
                        refreshChat();
                      }}
                      className="relative rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#F5F5F4] border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center">
                        <MessageSquare className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">
                          Messages {hasUnreadChat ? '• New' : ''}
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate">Support &amp; stores</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAccountModal({ open: true, tab: 'account' })}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#F5F5F4] border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center">
                        <User className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">Account &amp; Devices</p>
                        <p className="text-[11px] text-[#64748B] truncate">Password &amp; privacy</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={openDownloads}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center">
                        <Download className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">Get Apps</p>
                        <p className="text-[11px] text-[#64748B] truncate">Android &amp; Windows</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPermissionsModalOpen(true)}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#F5F5F4] border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center">
                        <Shield className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">Permissions</p>
                        <p className="text-[11px] text-[#64748B] truncate">Camera &amp; location</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAccountModal({ open: true, tab: 'help' })}
                      className="rounded-[8px] bg-[#FFFFFF] border border-[#E2E8F0] hover:border-[#E85D04] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                    >
                      <div className="w-8 h-8 rounded-[6px] bg-[#FFF7ED] border border-[#FED7AA] text-[#E85D04] flex items-center justify-center">
                        <HelpCircle className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="text-xs font-bold text-[#0F172A] truncate">Help &amp; Guides</p>
                        <p className="text-[11px] text-[#64748B] truncate">FAQ &amp; terms</p>
                      </div>
                    </button>

                    {session.admin && (
                      <button
                        type="button"
                        onClick={() => setAccountModal({ open: true, tab: 'admin' })}
                        className="rounded-[8px] bg-[#FFFFFF] border border-[#A7F3D0] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left min-h-[92px] transition-colors"
                      >
                        <div className="w-8 h-8 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center">
                          <Shield className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 w-full">
                          <p className="text-xs font-bold text-[#0F172A] truncate">Admin Console</p>
                          <p className="text-[11px] text-[#64748B] truncate">Moderation &amp; rules</p>
                        </div>
                      </button>
                    )}
                  </div>
                </section>
              </div>
            )}
          </main>
        </div>
      )}

      {/* Iota assistant */}
      <IotaPanel token={session.token} identity={session.uid} />

      {/* Direct & Support Chat Modal */}
      <SupportChatModal
        open={chatOpen}
        onClose={() => {
          setChatOpen(false);
          if (mallChatReturnRef.current) {
            mallChatReturnRef.current = false;
            setMallInitialTab('home');
            setMallRoute({ open: true, storeSlug: null });
          }
        }}
        token={session.token}
        myUid={session.uid}
        isAdmin={session.admin}
        appMode={portal === 'vendor' ? 'business' : 'consumer'}
        threads={mergedChatThreads}
        activeThreadId={currentThreadId}
        messages={cache.chatMessages[currentThreadId] || []}
        queuedMessages={cache.chatQueued[currentThreadId] || []}
        loading={chatLoading}
        initialTopic={chatInitialTopic}
        onSelectThread={(tid) => {
          setActiveThreadId(tid);
          refreshChat(tid);
        }}
        onRefresh={() => refreshChat(currentThreadId)}
        onSendMessage={handleSendChat}
      />

      <PermissionsHardwareModal
        open={permissionsModalOpen}
        uid={session.uid}
        mode="consumer"
        accent="blue"
        onClose={() => setPermissionsModalOpen(false)}
        onLocationDetected={(loc) => {
          handleChangeConsumerLocation({
            county: loc.county,
            town: loc.town,
            source: 'gps',
            updatedAt: new Date().toISOString(),
          });
          notify(`Location synced to ${loc.town}, ${loc.county}`);
        }}
      />

      {/* Account, Help & Admin Modal */}
      <AccountAndHelpModal
        open={accountModal.open}
        initialTab={accountModal.tab}
        onClose={() => setAccountModal((s) => ({ ...s, open: false }))}
        session={session}
        staffRole={loadStaffRole(session.uid)}
        lastSynced={cache.lastSynced}
        pendingCount={pendingCount}
        syncing={syncing}
        conflicts={cache.conflicts}
        policies={policies}
        onSyncNow={() => syncNow(false)}
        onHelpNavigate={(target) => {
          setAccountModal((s) => ({ ...s, open: false }));
          handleGlobalSearchSelect(target);
        }}
        onHelpAskSupport={(question) => {
          setAccountModal((s) => ({ ...s, open: false }));
          setChatInitialTopic(question);
          setChatOpen(true);
          refreshChat();
        }}
        onResolveConflict={(conflict: SyncConflict, keep: 'mine' | 'theirs') => {
          updateCache((cur) => {
            const resolved = resolveConflict(cur.base, cur.local, conflict, keep);
            return {
              ...cur,
              base: resolved.base,
              local: resolved.local,
              conflicts: cur.conflicts.filter(
                (c) => !(c.kind === conflict.kind && c.key === conflict.key)
              ),
            };
          });
          notify('Conflict resolved — syncing...');
          window.setTimeout(() => syncNow(true), 400);
        }}
        onRenameUsername={async (newName) => {
          const res = await api.renameUsername(session.token, newName);
          setSession((cur) => (cur ? { ...cur, username: res.username } : cur));
          notify(`Username updated to @${res.username}`);
        }}
        onToggleMessageVisibility={async (visible) => {
          const res = await api.updateProfileSettings(session.token, { msg_visible: visible });
          setSession((cur) => (cur ? { ...cur, msg_visible: res.msg_visible } : cur));
          await refreshVendorMarketOnly();
          notify(
            res.msg_visible
              ? 'Your username is now visible in Message Search'
              : 'Your username is hidden from Message Search'
          );
        }}
        onChangePassword={async (curr, next) => {
          let nextWrappedDekPw: string | undefined;
          if (session.vault_envelope?.vault_salt && session.vault_envelope?.wrapped_dek_pw) {
            const activeDek =
              vaultDekRef.current ||
              (await unwrapDekWithPassword(
                session.vault_envelope.wrapped_dek_pw,
                curr,
                session.vault_envelope.vault_salt
              ));
            nextWrappedDekPw = await wrapDekWithPassword(
              activeDek,
              next,
              session.vault_envelope.vault_salt
            );
          }
          const res = await api.changePassword(session.token, curr, next, nextWrappedDekPw);
          if (res.staff_token) setStaffToken(session.uid, res.staff_token);
          setSession((cur) =>
            cur
              ? {
                  ...cur,
                  token: res.token,
                  has_local_password: true,
                  vault_envelope:
                    cur.vault_envelope && nextWrappedDekPw
                      ? { ...cur.vault_envelope, wrapped_dek_pw: nextWrappedDekPw }
                      : cur.vault_envelope,
                }
              : cur
          );
        }}
        onEnableEncryption={async (passphrase) => {
          const s = sessionRef.current;
          if (!s) throw new Error('Not signed in');
          const bundle = await createClientVaultBundle(passphrase);
          let activeToken = s.token;
          if (s.has_local_password === false) {
            const pwRes = await api.changePassword(s.token, '', passphrase);
            activeToken = pwRes.token;
            if (pwRes.staff_token) setStaffToken(s.uid, pwRes.staff_token);
          }
          const compact = stripStaticProducts(cacheRef.current.local);
          const cipher = await encryptVaultState(s.uid, 1, bundle.vaultDek, compact);
          const initRes = await api.initVaultEnvelope(activeToken, {
            vault_salt: bundle.vaultSalt,
            wrapped_dek_pw: bundle.wrappedDekPw,
            wrapped_dek_recovery: bundle.wrappedDekRecovery,
            vault_ciphertext: cipher,
          });
          vaultDekRef.current = bundle.vaultDek;
          setVaultDek(bundle.vaultDek);
          vaultVersionRef.current = initRes.vault_envelope.version || 1;
          setVaultVersion(initRes.vault_envelope.version || 1);
          lastPushedVaultHashRef.current = sha256PlaintextHex(compact);
          setShowVaultUnlock(false);
          setSession((cur) =>
            cur
              ? {
                  ...cur,
                  token: activeToken,
                  has_local_password: true,
                  vault_envelope: initRes.vault_envelope,
                }
              : cur
          );
          updateCache((cur) => ({
            ...cur,
            base: cur.local,
            lastSynced: new Date().toISOString(),
          }));
          notify('End-to-End Encryption enabled');
          return bundle.recoveryKey;
        }}
        onDisableEncryption={async (authPayload) => {
          const s = sessionRef.current;
          if (!s) throw new Error('Not signed in');
          if (!vaultDekRef.current) {
            throw new Error('Unlock your vault first before disabling encryption.');
          }
          // 1. Push decrypted local ledger to Standard Cloud Sync BEFORE removing vault envelope
          const preSync = await api.sync(s.token, [], null, cacheRef.current.policies.updated || '');
          const serverBase = preSync.data || emptyHouseholdData();
          const changes = diffChanges(serverBase, cacheRef.current.local);
          const syncRes = await api.sync(
            s.token,
            changes,
            null,
            cacheRef.current.policies.updated || ''
          );
          // 2. Remove server vault envelope after confirming plaintext sync
          await api.disableVaultEnvelope(s.token, authPayload);
          lockAndWipeDek();
          setSession((cur) => (cur ? { ...cur, vault_envelope: null } : cur));
          updateCache((cur) => ({
            ...cur,
            base: cur.local,
            rev: syncRes.rev,
            lastSynced: new Date().toISOString(),
          }));
          notify('Switched to Standard Cloud Sync with all records intact');
        }}
        onDeleteAccount={async (auth) => {
          await api.deleteAccount(session.token, auth);
          await firebaseSignOut();
          await clearDecryptedFileCacheForUser(session.uid).catch(() => undefined);
          clearAccountCache(session.uid);
          lockAndWipeDek();
          setConsumerLocation(null);
          setSession(null);
          setAccountModal({ open: false, tab: 'account' });
          notify('Account and cloud data permanently deleted');
        }}
        onSignOut={async () => {
          const uid = session.uid;
          await api.signOut(session.token).catch(() => null);
          await firebaseSignOut();
          await clearDecryptedFileCacheForUser(uid).catch(() => undefined);
          lockAndWipeDek();
          setConsumerLocation(null);
          setSession(null);
          setAccountModal({ open: false, tab: 'account' });
        }}
        onSavePolicies={async (next) => {
          const res = await api.adminSavePolicies(session.token, next);
          setPolicies(res.policies);
        }}
        onPricingUpdated={(nextPricing) => {
          setPolicies((prev) => ({ ...prev, pricing: nextPricing }));
        }}
        onOpenDownloads={openDownloads}
        onDataMutated={() => {
          updateCache((cur) => ({ ...cur, rev: null, marketRev: null, vendorRev: null }));
          window.setTimeout(() => {
            syncNow(true);
            refreshMarket(true);
          }, 150);
        }}
        vaultDek={vaultDek}
        vaultVersion={vaultVersion}
        onRequestUnlockVault={() => {
          setAccountModal((s) => ({ ...s, open: false }));
          setShowVaultUnlock(true);
        }}
      />

      {session.vault_envelope && (
        <VaultUnlockModal
          open={showVaultUnlock && !vaultDek}
          username={session.username}
          envelope={session.vault_envelope}
          onUnlocked={(dek) => {
            vaultDekRef.current = dek;
            setVaultDek(dek);
            setShowVaultUnlock(false);
            window.setTimeout(() => syncNow(true), 50);
          }}
          onSignOut={async () => {
            const uid = session.uid;
            await api.signOut(session.token).catch(() => null);
            await firebaseSignOut();
            await clearDecryptedFileCacheForUser(uid).catch(() => undefined);
            lockAndWipeDek();
            setConsumerLocation(null);
            setSession(null);
          }}
        />
      )}

      <GlobalSearchPalette
        open={globalSearchOpen}
        availablePortals={availableSearchPortals}
        onClose={() => setGlobalSearchOpen(false)}
        onSelect={handleGlobalSearchSelect}
      />

      {/* Toast Notification (positioned cleanly above mobile bottom navigation) */}
      {toast && (
        <div
          className={`fixed left-3 right-3 sm:left-auto sm:right-6 z-[90] sm:max-w-sm ${
            session
              ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6'
              : 'bottom-4 lg:bottom-6'
          }`}
        >
          <div
            role={toast.tone === 'err' ? 'alert' : 'status'}
            aria-live={toast.tone === 'err' ? 'assertive' : 'polite'}
            aria-atomic="true"
            className={`rounded-[10px] border px-3.5 py-2.5 text-xs sm:text-sm font-medium bg-[#FFFFFF] shadow-lg flex items-center gap-2.5 ${
              toast.tone === 'err'
                ? 'border-[#FECACA] text-[#DC2626]'
                : 'border-[#A7F3D0] text-[#0F5132]'
            }`}
          >
            {toast.tone === 'err' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="flex-1 text-[#111827] break-words">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="text-[#6B7280] hover:text-[#111827] p-0.5 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
