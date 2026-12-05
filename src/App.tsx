import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Download,
  HelpCircle,
  LayoutGrid,
  MessageSquare,
  Receipt,
  RefreshCw,
  Shield,
  ShoppingCart,
  Store,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import { AccountAndHelpModal } from './components/AccountAndHelpModal.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { CalendarView } from './components/CalendarView.tsx';
import { DownloadsView } from './components/DownloadsView.tsx';
import { MarketPricesView } from './components/MarketPricesView.tsx';
import { PlannerView } from './components/PlannerView.tsx';
import { PurchasesView, type PurchasePrefill } from './components/PurchasesView.tsx';
import { resolveProductThumbnailUrl } from './components/ProductThumbnail.tsx';
import { SummaryView } from './components/SummaryView.tsx';
import { SupportChatModal } from './components/SupportChatModal.tsx';
import { VaultUnlockModal } from './components/VaultUnlockModal.tsx';
import { PermissionsHardwareModal } from './components/PermissionsHardwareModal.tsx';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import { ApiHttpError, api } from './lib/api.ts';
import { CONSUMER_GALLERY_BANNERS } from './lib/visualAssets.ts';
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

type MainTab = 'calendar' | 'purchases' | 'planner' | 'summary' | 'prices' | 'more';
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

function canonicalPeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [showDownloads, setShowDownloads] = useState(() =>
    typeof window !== 'undefined' ? isDownloadPath(window.location.pathname) : false
  );
  const [mallRoute, setMallRoute] = useState<{ open: boolean; storeSlug: string | null }>(() =>
    parseMarketplaceRoute()
  );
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

  const selectMainTab = useCallback(
    (nextTab: MainTab) => {
      if (nextTab === 'calendar') {
        setCalendarResetSeq((n) => n + 1);
      }
      if (nextTab === activeTab) {
        scrollViewportToTop(true);
        return;
      }
      setActiveTab(nextTab);
    },
    [activeTab, scrollViewportToTop]
  );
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
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onPopState = () => {
      setShowDownloads(isDownloadPath(window.location.pathname));
      setMallRoute(parseMarketplaceRoute());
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
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  const openDownloads = useCallback(() => {
    setShowDownloads(true);
    setMallRoute({ open: false, storeSlug: null });
    if (typeof window !== 'undefined' && !isDownloadPath(window.location.pathname)) {
      window.history.pushState({}, '', '/downloads');
    }
  }, []);

  const closeDownloads = useCallback(() => {
    setShowDownloads(false);
    if (typeof window !== 'undefined' && isDownloadPath(window.location.pathname)) {
      window.history.pushState({}, '', portal === 'vendor' ? '/business' : '/');
    }
  }, [portal]);

  const openMarketplaceMall = useCallback((slug: string | null = null) => {
    setShowDownloads(false);
    setMallRoute({ open: true, storeSlug: slug || null });
    if (typeof window !== 'undefined') {
      const targetPath = slug ? `/store/${encodeURIComponent(slug)}` : '/marketplace';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  const closeMarketplaceMall = useCallback(() => {
    setMallRoute({ open: false, storeSlug: null });
    if (typeof window !== 'undefined') {
      const target = portal === 'vendor' ? '/business' : '/';
      window.history.pushState({}, '', target);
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

        const threadsRes = await api.listThreads(s.token).catch(() => ({ threads: [] }));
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
          if (IS_BUSINESS_FLAVOR) {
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
    if (IS_BUSINESS_FLAVOR) {
      setPortal('vendor');
    } else if (IS_CONSUMER_FLAVOR) {
      setPortal('consumer');
    } else if (sess.role === 'vendor' && isBusinessPath(window.location.pathname)) {
      setPortal('vendor');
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

  if (showDownloads) {
    return (
      <DownloadsView
        policies={policies}
        isSignedIn={Boolean(session)}
        onBack={closeDownloads}
      />
    );
  }

  if (mallRoute.open) {
    return (
      <React.Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm font-medium text-slate-600">
            Loading Maze® Mall...
          </div>
        }
      >
        <MarketplaceMallView
          initialStoreSlug={mallRoute.storeSlug}
          defaultShopperName={session?.username || ''}
          defaultShopperPhone={session?.phone_number || ''}
          isSignedIn={Boolean(session)}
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
          onMessageStore={(listing) => {
            if (!session) {
              closeMarketplaceMall();
              notify('Sign in to send a direct encrypted message to this store.');
              return;
            }
            closeMarketplaceMall();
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
      <div
        className={`min-h-screen flex items-center justify-center ${
          isVendorBoot
            ? 'bg-gradient-to-br from-[#D5F2DF] via-[#E8F7EE] to-[#E1F3E8]'
            : 'bg-gradient-to-br from-[#D7E6FB] via-[#EAF1FB] to-[#E3ECFA]'
        }`}
      >
        <div className="text-center space-y-2.5">
          <img
            src={isVendorBoot ? '/business-icon.png' : '/icon.png'}
            alt={isVendorBoot ? 'Maze® Business' : 'Maze®'}
            className="w-14 h-14 rounded-2xl mx-auto border border-slate-200 shadow-sm object-cover bg-white"
            referrerPolicy="no-referrer"
          />
          <p className="text-sm font-semibold text-slate-700">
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

  const DESKTOP_NAV_ITEMS: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    { id: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'purchases', label: 'Purchases', icon: <Receipt className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'planner', label: 'Planner', icon: <ShoppingCart className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'summary', label: 'Summary', icon: <BarChart3 className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'prices', label: 'Prices', icon: <Store className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'more', label: 'More', icon: <LayoutGrid className="w-4 h-4" strokeWidth={1.75} /> },
  ];

  const MOBILE_NAV_ITEMS: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    { id: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'purchases', label: 'Purchases', icon: <Receipt className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'planner', label: 'Planner', icon: <ShoppingCart className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'prices', label: 'Prices', icon: <Store className="w-4 h-4" strokeWidth={1.75} /> },
    { id: 'more', label: 'More', icon: <LayoutGrid className="w-4 h-4" strokeWidth={1.75} /> },
  ];

  return (
    <>
      {portal === 'vendor' ? (
        <React.Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#D5F2DF] via-[#E8F7EE] to-[#E1F3E8]">
              <div className="text-center space-y-2">
                <img
                  src="/business-icon.png"
                  alt="Maze® Business"
                  className="w-12 h-12 rounded-2xl mx-auto border border-emerald-200 object-cover bg-white"
                  referrerPolicy="no-referrer"
                />
                <p className="text-sm font-semibold text-slate-700">Loading Maze® Business...</p>
              </div>
            </div>
          }
        >
          {IS_BUSINESS_FLAVOR && session.role !== 'vendor' && !session.admin ? (
            <BusinessAccountGate
              session={session}
              onUpgraded={(nextRole, nextProfile) =>
                setSession((cur) =>
                  cur ? { ...cur, role: nextRole, vendor_profile: nextProfile, msg_visible: true } : cur
                )
              }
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
              onNotify={notify}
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
              onSwitchToHousehold={IS_UNIFIED_FLAVOR ? () => navigatePortal('consumer') : undefined}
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
        <div className="warm-bento-canvas min-h-screen text-[#0F172A] flex flex-col pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
          {/* Top Bar with Translucent Glass 3-Zone Adaptive Navigation Dock */}
          <header className="sticky top-0 z-30 safe-top maze-header-shell bg-white/55 backdrop-blur-xl border-b border-white/50 shadow-[0_4px_24px_rgba(15,23,42,0.05)]">
            <div className="maze-header-inner">
              {/* Zone 1: Brand Left */}
              <div className="flex items-center gap-2 shrink-0">
                <img
                  src="/icon.png"
                  alt="Maze®"
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-white/70 object-cover shadow-xs shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0">
                  <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap block leading-tight">
                    Maze®
                  </span>
                  <span className="hidden xl:block text-[11px] text-slate-500 leading-none whitespace-nowrap">
                    Nyumba Yangu
                  </span>
                </div>
              </div>

              {/* Zone 2: Flexible / Scrollable Center Nav */}
              <div className="hidden lg:flex maze-header-center">
                <nav
                  className="mx-auto flex items-center gap-1 rounded-[18px] p-[4px] w-max shadow-[0_6px_24px_rgba(15,23,42,0.06)]"
                  aria-label="Primary navigation"
                  style={{
                    background: 'rgba(255, 255, 255, 0.68)',
                    backdropFilter: 'blur(18px)',
                    WebkitBackdropFilter: 'blur(18px)',
                    border: '1px solid rgba(255, 255, 255, 0.45)',
                  }}
                >
                  {DESKTOP_NAV_ITEMS.map((item) => {
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectMainTab(item.id)}
                        style={
                          active
                            ? { background: 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)' }
                            : undefined
                        }
                        className={`maze-nav-pill inline-flex items-center rounded-[13px] font-semibold transition-all duration-150 min-h-[36px] ${
                          active
                            ? 'text-white shadow-[0_4px_14px_rgba(37,99,235,0.35)]'
                            : 'text-[#334155] hover:bg-white/90 hover:-translate-y-px hover:text-slate-950 hover:shadow-xs'
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* Zone 3: Compact Utility Pills + Pinned Right Account/Admin Pill */}
              <div className="maze-header-right">
                {!isOnline && (
                  <span className="maze-action-pill inline-flex items-center font-semibold text-[#D97706] bg-amber-50/85 border border-amber-200/70 rounded-full backdrop-blur-md">
                    <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="hidden xl:inline">Offline</span>
                  </span>
                )}

                {!IS_BUSINESS_FLAVOR && (
                  <button
                    type="button"
                    onClick={() => openMarketplaceMall(null)}
                    title="Browse Maze® Multi-Vendor Mall"
                    className="hidden sm:inline-flex maze-action-pill items-center rounded-full border border-sky-300/70 bg-sky-50/80 backdrop-blur-md font-semibold text-[#1F5FCF] hover:bg-sky-100/85 hover:-translate-y-px min-h-[36px] transition-all shadow-xs"
                  >
                    <Store className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Mall</span>
                  </button>
                )}

                {IS_UNIFIED_FLAVOR && (
                  <button
                    type="button"
                    onClick={() => navigatePortal('vendor')}
                    title="Switch to Maze® Business"
                    className="hidden sm:inline-flex maze-action-pill items-center rounded-full border border-emerald-300/70 bg-emerald-50/75 backdrop-blur-md font-semibold text-[#248F3B] hover:bg-emerald-100/85 hover:-translate-y-px min-h-[36px] transition-all shadow-xs"
                  >
                    <Briefcase className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Business</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    syncNow(false);
                    refreshMarket(false);
                  }}
                  disabled={syncing || !isOnline}
                  aria-label={syncing ? 'Syncing' : pendingCount > 0 ? `Sync (${pendingCount})` : 'Synced'}
                  title={syncing ? 'Syncing...' : pendingCount > 0 ? `Sync (${pendingCount} pending)` : 'Cloud Synced — Click to refresh'}
                  className={`maze-action-pill inline-flex items-center rounded-full border backdrop-blur-md font-semibold disabled:opacity-50 min-h-[36px] transition-all hover:-translate-y-px shadow-xs ${
                    pendingCount > 0
                      ? 'border-amber-300/70 bg-amber-50/80 text-amber-800 hover:bg-amber-100/85'
                      : 'border-emerald-300/60 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/18'
                  }`}
                >
                  {syncing ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0284c7] shrink-0" strokeWidth={1.75} />
                  ) : (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        !isOnline
                          ? 'bg-slate-400'
                          : pendingCount > 0
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                      }`}
                    />
                  )}
                  <span className="hidden xl:inline">
                    {syncing ? 'Syncing' : pendingCount > 0 ? `Sync (${pendingCount})` : 'Synced'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setChatInitialTopic('');
                    setChatOpen(true);
                    refreshChat();
                  }}
                  aria-label="Messages"
                  title="Messages & Support"
                  className="relative maze-action-pill inline-flex items-center rounded-full border border-white/70 bg-white/72 backdrop-blur-md font-semibold text-[#334155] hover:bg-white/95 hover:-translate-y-px min-h-[36px] transition-all shadow-xs"
                >
                  <MessageSquare className="w-4 h-4 text-[#0284c7] shrink-0" strokeWidth={1.75} />
                  <span className="hidden xl:inline">Messages</span>
                  {hasUnreadChat && (
                    <span className="w-2 h-2 rounded-full bg-[#D92B2B] shrink-0" aria-label="Unread messages" />
                  )}
                </button>

                {!isInstalled && isInstallable && (
                  <button
                    type="button"
                    onClick={install}
                    aria-label="Install App"
                    title="Install Maze® App"
                    className="hidden sm:inline-flex maze-action-pill items-center rounded-full border border-sky-400/55 bg-white/60 backdrop-blur-md font-semibold text-[#0284c7] hover:bg-white/90 hover:-translate-y-px min-h-[36px] transition-all shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="hidden 2xl:inline">Install App</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setAccountModal({ open: true, tab: 'account' })}
                  title={session.admin ? 'Admin & Account Settings' : 'Account Settings'}
                  className="maze-action-pill shrink-0 inline-flex items-center rounded-full bg-slate-900/90 backdrop-blur-md border border-slate-700/60 text-white font-semibold hover:bg-slate-800 hover:-translate-y-px min-h-[36px] transition-all shadow-xs"
                >
                  {session.admin ? (
                    <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <User className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  )}
                  <span className="max-w-[72px] sm:max-w-[96px] truncate">{session.username}</span>
                </button>
              </div>
            </div>
          </header>

          {/* Platform-Neutral Update Notice */}
          {hasNewUpdate && (
            <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 text-xs text-slate-700">
              <div className="maze-container flex flex-wrap items-center justify-between gap-2">
                <span>
                  There is a new update available (<strong>v{policies.latest_android_version}</strong>).
                </span>
                {isBuiltinReleasePortalUrl(policies.android_download_url) ? (
                  <button
                    type="button"
                    onClick={openDownloads}
                    className="font-semibold text-[#1F5FCF] hover:underline"
                  >
                    View Release Portal
                  </button>
                ) : (
                  <a
                    href={resolveLiveDownloadUrl(policies.android_download_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#1F5FCF] hover:underline"
                  >
                    View Release Portal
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

            {activeTab === 'prices' && (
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
                onOpenPlanner={() => setActiveTab('planner')}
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
            )}

            {activeTab === 'more' && (
              <div className="space-y-6">
                {/* Profile Hero Banner */}
                <div className="relative rounded-3xl overflow-hidden shadow-md min-h-[154px] flex items-center">
                  <img
                    src={CONSUMER_GALLERY_BANNERS.sunlitPromenade}
                    alt="Household hub and account overview"
                    className="absolute inset-0 w-full h-full object-cover object-center"
                    referrerPolicy="no-referrer"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/95 via-[#152B56]/85 to-[#1E3A8A]/45"
                  />
                  <div className="relative z-10 w-full p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-white">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-13 h-13 rounded-2xl bg-white/15 backdrop-blur-md border border-white/30 text-white flex items-center justify-center text-base font-bold shrink-0 shadow-inner">
                        {session.username.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-300">
                          Household Profile &amp; Controls
                        </p>
                        <h2 className="text-base sm:text-lg font-bold text-white truncate mt-0.5">
                          {session.username}
                        </h2>
                        <p className="text-xs text-blue-100/90 mt-0.5 truncate">
                          {session.admin
                            ? 'Administrator'
                            : session.role === 'vendor'
                              ? 'Household & Business Account'
                              : 'Household Member'}{' '}
                          · {session.email || 'Verified account'}
                        </p>
                        <p className="text-xs text-blue-200/90 mt-1 tabular-nums">
                          {pendingCount > 0
                            ? `${pendingCount} pending change(s)`
                            : 'Cloud ledger synced'}
                          {cache.lastSynced
                            ? ` · ${new Date(cache.lastSynced).toLocaleTimeString()}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAccountModal({ open: true, tab: 'account' })}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 text-xs font-bold min-h-[44px] self-start sm:self-center shrink-0 shadow-md transition-colors"
                    >
                      Account Settings
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Quick Actions (Fluid Bento) */}
                <section className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">Quick Actions</h3>
                  <div className="maze-bento-grid">
                    {IS_UNIFIED_FLAVOR && (
                      <button
                        type="button"
                        onClick={() => navigatePortal('vendor')}
                        className="text-left bento-glass border-[#BCE6C6] hover:border-[#2EAB48] p-4 sm:p-5 flex items-center justify-between gap-3 hover:shadow-md transition-all"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-[#ECF9F0] border border-[#BCE6C6] flex items-center justify-center shrink-0">
                            <img
                              src="/business-icon.png"
                              alt="Maze Business"
                              className="w-7 h-7 object-contain"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900">
                              Switch to Maze® Business
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Open Quick POS, cashier PINs, stock &amp; M-Pesa ads
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#2EAB48] shrink-0" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openMarketplaceMall(null)}
                      className="text-left bento-glass border-sky-200 hover:border-[#1F5FCF] p-4 sm:p-5 flex items-center justify-between gap-3 hover:shadow-md transition-all"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 text-[#1F5FCF] flex items-center justify-center shrink-0">
                          <Store className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">
                            Maze® Multi-Vendor Mall
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Shop store mini-pages, flash deals &amp; Click &amp; Collect
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#1F5FCF] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('summary')}
                      className="text-left bento-glass hover:border-[#1F5FCF] p-4 sm:p-5 flex items-center justify-between gap-3 hover:shadow-md transition-all"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 text-[#1F5FCF] flex items-center justify-center shrink-0">
                          <BarChart3 className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">
                            Financial Summary &amp; A4 PDFs
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Monthly totals, daily activity &amp; printable statements
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#1F5FCF] shrink-0" />
                    </button>
                  </div>
                </section>

                {/* Quick Care (Fluid Auto-Fit Bento) */}
                <section className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">Quick Care</h3>
                  <div className="maze-bento-grid">
                    <button
                      type="button"
                      onClick={() => {
                        syncNow(false);
                        refreshMarket(true);
                      }}
                      className="bento-glass hover:border-blue-300 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#1F5FCF] flex items-center justify-center">
                        <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Sync Ledger Now</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Refresh cloud data</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setChatInitialTopic('');
                        setChatOpen(true);
                        refreshChat();
                      }}
                      className="relative bento-glass hover:border-blue-300 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#1F5FCF] flex items-center justify-center">
                        <MessageSquare className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          Messages {hasUnreadChat ? '(New)' : ''}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Support &amp; direct chat</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAccountModal({ open: true, tab: 'account' })}
                      className="bento-glass hover:border-slate-300 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                        <User className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Account &amp; Security</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Devices, password &amp; privacy</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={openDownloads}
                      className="bento-glass hover:border-[#2EAB48]/60 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#ECF9F0] text-[#2EAB48] flex items-center justify-center">
                        <Download className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Android &amp; Windows Apps</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Download .apk / .exe</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPermissionsModalOpen(true)}
                      className="bento-glass hover:border-blue-300 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#1F5FCF] flex items-center justify-center">
                        <Shield className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Permissions &amp; Sensors</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Camera, GPS &amp; Bluetooth</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAccountModal({ open: true, tab: 'help' })}
                      className="bento-glass hover:border-amber-300 p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                    >
                      <div className="w-9 h-9 rounded-xl bg-amber-50 text-[#D97706] flex items-center justify-center">
                        <HelpCircle className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Help, Privacy &amp; PDFs</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Guides, DPA &amp; Terms</p>
                      </div>
                    </button>

                    {session.admin && (
                      <button
                        type="button"
                        onClick={() => setAccountModal({ open: true, tab: 'admin' })}
                        className="bento-glass border-[#BCE6C6] hover:border-[#2EAB48] p-4 flex flex-col items-start gap-2.5 text-left min-h-[108px] hover:shadow-md transition-all"
                      >
                        <div className="w-9 h-9 rounded-xl bg-[#ECF9F0] text-[#2EAB48] flex items-center justify-center">
                          <Shield className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-slate-900">Admin Console</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">Governance, moderation &amp; policies</p>
                        </div>
                      </button>
                    )}
                  </div>
                </section>
              </div>
            )}
          </main>

          {/* Mobile Bottom Navigation */}
          <nav
            aria-label="Mobile navigation"
            className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/92 backdrop-blur-md border-t border-slate-200/80 px-2 pt-1.5 safe-bottom grid grid-cols-5 gap-1 shadow-lg shadow-slate-900/5"
          >
            {MOBILE_NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectMainTab(item.id)}
                  className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                    active ? 'text-[#1F5FCF] bg-blue-50/90' : 'text-slate-500'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* Direct & Support Chat Modal */}
      <SupportChatModal
        open={chatOpen}
        onClose={() => setChatOpen(false)}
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
        lastSynced={cache.lastSynced}
        pendingCount={pendingCount}
        syncing={syncing}
        conflicts={cache.conflicts}
        policies={policies}
        onSyncNow={() => syncNow(false)}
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

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 max-w-sm">
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium bg-white flex items-center gap-2.5 ${
              toast.tone === 'err'
                ? 'border-red-300 text-[#D92B2B]'
                : 'border-emerald-300 text-[#16A34A]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-slate-800">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-700 p-0.5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
