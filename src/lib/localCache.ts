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
  EtimsVendorConfig,
  HouseholdData,
  MarketPriceEntry,
  Policies,
  SalePaymentMethod,
  SponsoredAd,
  SyncConflict,
  VendorListing,
  VendorSku,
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
const POS_CATALOG_CACHE_PREFIX = 'maze_pos_catalog_cache_v1:';
const IDB_DB_NAME = 'maze_pos_offline_db';
const IDB_STORE_NAME = 'offline_kv';

export interface OfflinePosSaleRecord {
  id: string;
  sale_uuid: string;
  date: string;
  items: Array<Record<string, unknown>>;
  payment_method?: SalePaymentMethod;
  payment_reference?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_kra_pin?: string;
  provisional_receipt_no?: string;
  total_kes?: number;
  attempts?: number;
  last_error?: string;
  created_at: string;
}

// Legacy alias preserved for imports
export type OfflinePosBatch = OfflinePosSaleRecord;

export interface CachedPosWorkspaceCatalog {
  skus: VendorSku[];
  customers: string[];
  etimsConfig?: EtimsVendorConfig | null;
  updatedAt: string;
}

export function generateSaleUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function computeOfflineBackoffMs(attempts: number): number {
  const step = Math.max(0, Math.min(6, Math.round(attempts || 0)));
  const delays = [5_000, 15_000, 45_000, 120_000, 300_000, 600_000, 600_000];
  return delays[step] ?? 60_000;
}

function openOfflineIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutValue(key: string, value: unknown): Promise<void> {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      if (value === null || value === undefined) {
        store.delete(key);
      } else {
        store.put(value, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetValue<T>(key: string): Promise<T | null> {
  const db = await openOfflineIdb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function loadOfflinePosSalesQueue(uid: string): OfflinePosSaleRecord[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(POS_OFFLINE_QUEUE_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as OfflinePosSaleRecord[]).map((row) => ({
      ...row,
      sale_uuid: row.sale_uuid || row.id || generateSaleUuid(),
    }));
  } catch {
    return [];
  }
}

export async function loadOfflinePosSalesQueueAsync(uid: string): Promise<OfflinePosSaleRecord[]> {
  if (!uid || typeof window === 'undefined') return [];
  const idbRows = await idbGetValue<OfflinePosSaleRecord[]>(`sales_queue:${uid}`);
  if (Array.isArray(idbRows) && idbRows.length > 0) {
    return idbRows.map((row) => ({
      ...row,
      sale_uuid: row.sale_uuid || row.id || generateSaleUuid(),
    }));
  }
  return loadOfflinePosSalesQueue(uid);
}

export function saveOfflinePosSalesQueue(uid: string, batches: OfflinePosSaleRecord[]): void {
  if (!uid || typeof window === 'undefined') return;
  const trimmed = batches.slice(0, 200);
  try {
    if (!trimmed.length) {
      window.localStorage.removeItem(POS_OFFLINE_QUEUE_PREFIX + uid);
    } else {
      window.localStorage.setItem(POS_OFFLINE_QUEUE_PREFIX + uid, JSON.stringify(trimmed));
    }
  } catch {
    // ignore storage quota errors; IndexedDB mirror still persists larger offline batches
  }
  void idbPutValue(`sales_queue:${uid}`, trimmed.length ? trimmed : null);
}

export function loadCachedPosCatalog(uid: string): CachedPosWorkspaceCatalog | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(POS_CATALOG_CACHE_PREFIX + uid);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPosWorkspaceCatalog>;
    if (!parsed || !Array.isArray(parsed.skus)) return null;
    return {
      skus: parsed.skus,
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      etimsConfig: parsed.etimsConfig || null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function loadCachedPosCatalogAsync(uid: string): Promise<CachedPosWorkspaceCatalog | null> {
  if (!uid || typeof window === 'undefined') return null;
  const idbCat = await idbGetValue<CachedPosWorkspaceCatalog>(`catalog:${uid}`);
  if (idbCat && Array.isArray(idbCat.skus) && idbCat.skus.length > 0) {
    return idbCat;
  }
  return loadCachedPosCatalog(uid);
}

export function saveCachedPosCatalog(uid: string, data: CachedPosWorkspaceCatalog): void {
  if (!uid || typeof window === 'undefined') return;
  const payload: CachedPosWorkspaceCatalog = {
    skus: (data.skus || []).slice(0, 5000),
    customers: (data.customers || []).slice(0, 500),
    etimsConfig: data.etimsConfig || null,
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
  void idbPutValue(`catalog:${uid}`, payload);
  try {
    // Keep lightweight snapshot in localStorage without bloated base64 photos if quota is tight
    const compactSkus = payload.skus.map((s) =>
      s.image_url && s.image_url.length > 4096 ? { ...s, image_url: undefined } : s
    );
    window.localStorage.setItem(
      POS_CATALOG_CACHE_PREFIX + uid,
      JSON.stringify({ ...payload, skus: compactSkus })
    );
  } catch {
    // IndexedDB copy remains available
  }
}

// ---------- Closed-Period ERP IndexedDB Cache (Zero-Read Replay) ----------

const ERP_CLOSED_PERIOD_KEY = (uid: string, periodYm: string) => `erp_closed:${uid}:${periodYm}`;

export async function saveClosedErpPeriodCache<T>(uid: string, periodYm: string, payload: T): Promise<void> {
  if (!uid || !periodYm || typeof window === 'undefined') return;
  const currentYm = new Date().toISOString().slice(0, 7);
  // Only permanently cache closed historical periods in IndexedDB; always keep short TTL for current open month
  const record = {
    periodYm,
    isClosed: periodYm < currentYm,
    cachedAt: new Date().toISOString(),
    payload,
  };
  await idbPutValue(ERP_CLOSED_PERIOD_KEY(uid, periodYm), record);
}

export async function loadClosedErpPeriodCache<T>(
  uid: string,
  periodYm: string
): Promise<{ payload: T; cachedAt: string; isClosed: boolean } | null> {
  if (!uid || !periodYm || typeof window === 'undefined') return null;
  const row = await idbGetValue<{ periodYm: string; isClosed: boolean; cachedAt: string; payload: T }>(
    ERP_CLOSED_PERIOD_KEY(uid, periodYm)
  );
  if (!row || !row.payload) return null;
  return { payload: row.payload, cachedAt: row.cachedAt, isClosed: Boolean(row.isClosed) };
}

// ---------- Multi-Vendor Marketplace Cart Storage ----------

const MARKETPLACE_CART_KEY = 'maze_marketplace_cart_v1';

export interface MarketplaceCartEntry {
  business_id: string;
  shop_name: string;
  store_slug: string;
  sku_id: string;
  listing_id?: string;
  product_name: string;
  unit: string;
  qty: number;
  unit_price_kes: number;
  promo_price_kes?: number;
  image_url?: string;
  local_delivery_enabled?: boolean;
  local_delivery_fee_kes?: number;
  has_daraja_stk?: boolean;
  mpesa_till_or_paybill?: string;
  referral_tag?: string;
}

export function loadMarketplaceCart(): MarketplaceCartEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MARKETPLACE_CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MarketplaceCartEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveMarketplaceCart(items: MarketplaceCartEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (!items.length) {
      window.localStorage.removeItem(MARKETPLACE_CART_KEY);
    } else {
      window.localStorage.setItem(MARKETPLACE_CART_KEY, JSON.stringify(items.slice(0, 120)));
    }
  } catch {
    // ignore storage quota
  }
}

export function clearMarketplaceCart(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(MARKETPLACE_CART_KEY);
  } catch {
    // ignore
  }
}
