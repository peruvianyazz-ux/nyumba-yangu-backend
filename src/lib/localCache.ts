import {
  APP_VERSION,
  defaultPolicies,
  emptyHouseholdData,
  stripStaticProducts,
  withStaticProducts,
} from '../shared/syncCore.ts';
import type {
  ChatMessage,
  ChatThreadSummary,
  HouseholdData,
  MarketPriceEntry,
  Policies,
  SponsoredAd,
  SyncConflict,
  VendorListing,
} from '../shared/types.ts';

export interface AccountLocalCache {
  base: HouseholdData;
  local: HouseholdData;
  conflicts: SyncConflict[];
  rev: number | null;
  lastSynced: string | null;
  marketRev: number | null;
  marketPrices: MarketPriceEntry[];
  marketAds: SponsoredAd[];
  vendorRev: number | null;
  vendorListings: VendorListing[];
  policies: Policies;
  seenVersion: string;
  chatThreads: ChatThreadSummary[];
  chatMessages: Record<string, ChatMessage[]>;
  chatQueued: Record<string, ChatMessage[]>;
  chatMark: string | null;
}

const CACHE_PREFIX = 'maze_cache_v2:';

export function emptyAccountCache(): AccountLocalCache {
  return {
    base: emptyHouseholdData(),
    local: emptyHouseholdData(),
    conflicts: [],
    rev: null,
    lastSynced: null,
    marketRev: null,
    marketPrices: [],
    marketAds: [],
    vendorRev: null,
    vendorListings: [],
    policies: defaultPolicies(),
    seenVersion: APP_VERSION,
    chatThreads: [],
    chatMessages: {},
    chatQueued: {},
    chatMark: null,
  };
}

export function loadAccountCache(uid: string): AccountLocalCache {
  if (!uid || typeof window === 'undefined') return emptyAccountCache();
  try {
    const raw =
      window.localStorage.getItem(CACHE_PREFIX + uid) ||
      window.localStorage.getItem('maze_cache_v1:' + uid);
    if (!raw) return emptyAccountCache();
    const parsed = JSON.parse(raw) as Partial<AccountLocalCache>;
    const def = emptyAccountCache();
    const vendorListings = Array.isArray(parsed.vendorListings) ? parsed.vendorListings : [];
    const hasStaleVendorCache =
      vendorListings.length > 0 && vendorListings.every((v) => v.stock_display_mode === undefined);
    return {
      base: parsed.base ? withStaticProducts(parsed.base) : def.base,
      local: parsed.local ? withStaticProducts(parsed.local) : def.local,
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
      rev: typeof parsed.rev === 'number' ? parsed.rev : null,
      lastSynced: typeof parsed.lastSynced === 'string' ? parsed.lastSynced : null,
      marketRev: typeof parsed.marketRev === 'number' ? parsed.marketRev : null,
      marketPrices: Array.isArray(parsed.marketPrices) ? parsed.marketPrices : [],
      marketAds: Array.isArray(parsed.marketAds) ? parsed.marketAds : [],
      vendorRev: hasStaleVendorCache ? null : typeof parsed.vendorRev === 'number' ? parsed.vendorRev : null,
      vendorListings,
      policies: { ...def.policies, ...(parsed.policies || {}) },
      seenVersion: typeof parsed.seenVersion === 'string' ? parsed.seenVersion : APP_VERSION,
      chatThreads: Array.isArray(parsed.chatThreads) ? parsed.chatThreads : [],
      chatMessages:
        parsed.chatMessages && typeof parsed.chatMessages === 'object' ? parsed.chatMessages : {},
      chatQueued:
        parsed.chatQueued && typeof parsed.chatQueued === 'object' ? parsed.chatQueued : {},
      chatMark: typeof parsed.chatMark === 'string' ? parsed.chatMark : null,
    };
  } catch {
    return emptyAccountCache();
  }
}

export function saveAccountCache(uid: string, cache: AccountLocalCache): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    const compact = {
      ...cache,
      base: stripStaticProducts(cache.base),
      local: stripStaticProducts(cache.local),
    };
    window.localStorage.setItem(CACHE_PREFIX + uid, JSON.stringify(compact));
  } catch {
    // Ignore quota exceeded
  }
}

export function clearAccountCache(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CACHE_PREFIX + uid);
    window.localStorage.removeItem('maze_cache_v1:' + uid);
  } catch {
    // ignore
  }
}
