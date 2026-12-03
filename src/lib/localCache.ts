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
import type { ConsumerLocationPreference } from '../shared/kenyaLocations.ts';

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

const LOCATION_PREFIX = 'maze_consumer_location_v1:';

export function loadConsumerLocation(uid: string): ConsumerLocationPreference | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCATION_PREFIX + uid);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConsumerLocationPreference>;
    if (!parsed || typeof parsed.county !== 'string' || !parsed.county.trim()) return null;
    return {
      county: parsed.county.trim(),
      town: typeof parsed.town === 'string' ? parsed.town.trim() : '',
      source: parsed.source === 'gps' ? 'gps' : 'manual',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      ...(typeof parsed.lat === 'number' ? { lat: parsed.lat } : {}),
      ...(typeof parsed.lng === 'number' ? { lng: parsed.lng } : {}),
    };
  } catch {
    return null;
  }
}

export function saveConsumerLocation(uid: string, pref: ConsumerLocationPreference | null): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (!pref) {
      window.localStorage.removeItem(LOCATION_PREFIX + uid);
    } else {
      window.localStorage.setItem(LOCATION_PREFIX + uid, JSON.stringify(pref));
    }
  } catch {
    // ignore
  }
}

const POS_OFFLINE_QUEUE_PREFIX = 'maze_pos_offline_queue_v1:';

export interface OfflinePosBatch {
  id: string;
  date: string;
  items: Array<Record<string, unknown>>;
  created_at: string;
}

export function loadOfflinePosSalesQueue(uid: string): OfflinePosBatch[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(POS_OFFLINE_QUEUE_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflinePosBatch[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflinePosSalesQueue(uid: string, batches: OfflinePosBatch[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (!batches.length) {
      window.localStorage.removeItem(POS_OFFLINE_QUEUE_PREFIX + uid);
    } else {
      window.localStorage.setItem(POS_OFFLINE_QUEUE_PREFIX + uid, JSON.stringify(batches.slice(0, 100)));
    }
  } catch {
    // ignore
  }
}

