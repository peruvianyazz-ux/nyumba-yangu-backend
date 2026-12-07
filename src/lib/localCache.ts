import {
  APP_VERSION,
  defaultPolicies,
  emptyHouseholdData,
  stripStaticProducts,
  withStaticProducts,
} from '../shared/syncCore.ts';
import type { ConsumerLocationPreference } from '../shared/kenyaLocations.ts';
import {
  OFFLINE_IDB_STORES,
  computeNextRetryAtIso,
  computeOfflineSyncStatus,
  computeRetryBackoffMs,
  deduplicateSalesByUuid,
  selectEvictableCacheEntries,
  upsertSaleByUuid,
  type CacheEvictionCandidate,
  type OfflineReceiptQueueItem,
  type OfflineSyncItemStatus,
  type OfflineSyncStatus,
  type OfflineSyncStoreName,
  type RegisteredPosDevice,
  type StorageQuotaEstimate,
} from '../shared/offlineSync/syncQueue.ts';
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

export type {
  OfflineReceiptQueueItem,
  OfflineSyncItemStatus,
  OfflineSyncStatus,
  OfflineSyncStoreName,
  RegisteredPosDevice,
  StorageQuotaEstimate,
};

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

export interface OfflinePosSaleRecord {
  id: string;
  uid?: string;
  sale_uuid: string;
  device_id?: string;
  date: string;
  items: Array<Record<string, unknown>>;
  payment_method?: SalePaymentMethod;
  payment_reference?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_kra_pin?: string;
  provisional_receipt_no?: string;
  total_kes?: number;
  status?: OfflineSyncItemStatus;
  attempts?: number;
  next_retry_at?: string | null;
  last_error?: string;
  created_at: string;
  updated_at?: string;
}

// Legacy alias preserved for imports
export type OfflinePosBatch = OfflinePosSaleRecord;

export interface CachedPosWorkspaceCatalog {
  skus: VendorSku[];
  customers: string[];
  etimsConfig?: EtimsVendorConfig | null;
  updatedAt: string;
}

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

interface StoredSkuEntry {
  cache_key: string;
  uid: string;
  sku_id: string;
  sku: VendorSku;
  updated_at: string;
}

interface StoredCatalogEntry {
  key: string;
  uid: string;
  kind: string;
  value: unknown;
  updated_at: string;
}

interface StoredPriceEntry {
  key: string;
  uid: string;
  value: unknown;
  updated_at: string;
}

interface StoredHardwareEntry {
  key: string;
  uid: string;
  kind: 'peripherals' | 'device_registration';
  value: unknown;
  updated_at: string;
}

const IDB_DB_NAME = 'maze_pos_offline_db';
const IDB_DB_VERSION = 2;
const LEGACY_KV_STORE = 'offline_kv';
const LEGACY_MIGRATION_META_KEY = '__meta:ls_migrated_v1';
const DEFAULT_FALLBACK_QUOTA_BYTES = 50 * 1024 * 1024;

// Legacy localStorage prefixes read & cleared once during migration
const LEGACY_PREFIXES = {
  cacheV2: 'maze_cache_v2:',
  cacheV1: 'maze_cache_v1:',
  location: 'maze_consumer_location_v1:',
  posQueue: 'maze_pos_offline_queue_v1:',
  posCatalog: 'maze_pos_catalog_cache_v1:',
  posHardware: 'maze_pos_hardware_v1:',
  marketplaceCart: 'maze_marketplace_cart_v1',
} as const;

// In-memory mirrors for synchronous React state reads backed by IndexedDB
const memAccountCache = new Map<string, AccountLocalCache>();
const memLocationCache = new Map<string, ConsumerLocationPreference | null>();
const memSalesQueue = new Map<string, OfflinePosSaleRecord[]>();
const memReceiptsQueue = new Map<string, OfflineReceiptQueueItem[]>();
const memPosCatalog = new Map<string, CachedPosWorkspaceCatalog>();
const memPriceCache = new Map<string, StoredPriceEntry>();
const memHardwarePeripherals = new Map<string, unknown[]>();
const memDeviceRegistrations = new Map<string, RegisteredPosDevice>();
const memSyncLastAt = new Map<string, string | null>();
const memOfflineLicenses = new Map<string, unknown>();
const memLicenseLastSeenMs = new Map<string, number>();
let memMarketplaceCart: MarketplaceCartEntry[] = [];

const changeListeners = new Set<() => void>();
function emitCacheChange(): void {
  for (const fn of changeListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeLocalCacheChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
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
  return computeRetryBackoffMs(attempts, 5_000, 600_000);
}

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

function normalizeAccountCacheShape(parsed: Partial<AccountLocalCache>): AccountLocalCache {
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
}

// ---------- Hand-written IndexedDB Wrapper (Zero Dependencies) ----------

let dbPromise: Promise<IDBDatabase | null> | null = null;
let migrationPromise: Promise<void> | null = null;

function ensureStoreWithIndexes(
  db: IDBDatabase,
  tx: IDBTransaction | null,
  name: OfflineSyncStoreName,
  keyPath: string,
  indexes: string[]
): void {
  let store: IDBObjectStore;
  if (!db.objectStoreNames.contains(name)) {
    store = db.createObjectStore(name, { keyPath });
  } else if (tx) {
    store = tx.objectStore(name);
  } else {
    return;
  }
  for (const idx of indexes) {
    if (!store.indexNames.contains(idx)) {
      store.createIndex(idx, idx, { unique: false });
    }
  }
}

function openOfflineIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, IDB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const tx = req.transaction;
        ensureStoreWithIndexes(db, tx, 'skus', 'cache_key', ['uid', 'updated_at']);
        ensureStoreWithIndexes(db, tx, 'sales_queue', 'sale_uuid', [
          'uid',
          'status',
          'created_at',
        ]);
        ensureStoreWithIndexes(db, tx, 'receipts_queue', 'receipt_id', [
          'uid',
          'sale_uuid',
          'status',
          'created_at',
        ]);
        ensureStoreWithIndexes(db, tx, 'catalog_cache', 'key', ['uid', 'updated_at']);
        ensureStoreWithIndexes(db, tx, 'price_cache', 'key', ['uid', 'updated_at']);
        ensureStoreWithIndexes(db, tx, 'pos_hardware', 'key', ['uid', 'updated_at']);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet<T>(storeName: OfflineSyncStoreName, key: IDBValidKey): Promise<T | null> {
  const db = await openOfflineIdb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(storeName: OfflineSyncStoreName, value: unknown): Promise<void> {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbPutMany(storeName: OfflineSyncStoreName, values: unknown[]): Promise<void> {
  if (values.length === 0) return;
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const val of values) {
        store.put(val);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(storeName: OfflineSyncStoreName, key: IDBValidKey): Promise<void> {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetAllByUid<T>(storeName: OfflineSyncStoreName, uid: string): Promise<T[]> {
  const db = await openOfflineIdb();
  if (!db) return [];
  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      if (store.indexNames.contains('uid')) {
        const req = store.index('uid').getAll(uid);
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
        req.onerror = () => resolve([]);
      } else {
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
        req.onerror = () => resolve([]);
      }
    } catch {
      resolve([]);
    }
  });
}

async function idbGetAll<T>(storeName: OfflineSyncStoreName): Promise<T[]> {
  const db = await openOfflineIdb();
  if (!db) return [];
  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbReplaceUidRecords(
  storeName: OfflineSyncStoreName,
  uid: string,
  keyField: string,
  nextRows: Array<Record<string, unknown>>
): Promise<void> {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const nextKeys = new Set(nextRows.map((r) => String(r[keyField] || '')));

      const writeAll = () => {
        for (const row of nextRows) {
          store.put(row);
        }
      };

      if (store.indexNames.contains('uid')) {
        const req = store.index('uid').getAllKeys(uid);
        req.onsuccess = () => {
          const keys = Array.isArray(req.result) ? req.result : [];
          for (const k of keys) {
            if (!nextKeys.has(String(k))) {
              store.delete(k);
            }
          }
          writeAll();
        };
        req.onerror = () => writeAll();
      } else {
        writeAll();
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function normalizePosSaleRecord(
  uid: string,
  row: OfflinePosSaleRecord
): OfflinePosSaleRecord {
  const nowIso = new Date().toISOString();
  const saleUuid = String(row.sale_uuid || row.id || generateSaleUuid()).trim();
  return {
    ...row,
    uid,
    sale_uuid: saleUuid,
    status:
      row.status === 'synced' || row.status === 'failed' || row.status === 'syncing'
        ? row.status
        : 'pending',
    attempts: Math.max(0, Math.trunc(Number(row.attempts || 0))),
    next_retry_at: row.next_retry_at ?? null,
    created_at: row.created_at || nowIso,
    updated_at: row.updated_at || nowIso,
  };
}

// ---------- One-Time LocalStorage + v1 IDB Migration ----------

async function migrateLegacyV1KvStore(db: IDBDatabase): Promise<void> {
  if (!db.objectStoreNames.contains(LEGACY_KV_STORE)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(
        [LEGACY_KV_STORE, 'sales_queue', 'catalog_cache', 'skus'],
        'readwrite'
      );
      const oldStore = tx.objectStore(LEGACY_KV_STORE);
      const salesStore = tx.objectStore('sales_queue');
      const catalogStore = tx.objectStore('catalog_cache');
      const skusStore = tx.objectStore('skus');
      const req = oldStore.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          oldStore.clear();
          return;
        }
        const key = String(cursor.key || '');
        const val = cursor.value;
        const nowIso = new Date().toISOString();
        if (key.startsWith('sales_queue:') && Array.isArray(val)) {
          const uid = key.slice('sales_queue:'.length);
          for (const item of val as OfflinePosSaleRecord[]) {
            const norm = normalizePosSaleRecord(uid, item);
            salesStore.put(norm);
          }
        } else if (key.startsWith('catalog:') && val && typeof val === 'object') {
          const uid = key.slice('catalog:'.length);
          const cat = val as CachedPosWorkspaceCatalog;
          for (const sku of cat.skus || []) {
            skusStore.put({
              cache_key: `${uid}:${sku.id}`,
              uid,
              sku_id: sku.id,
              sku,
              updated_at: cat.updatedAt || nowIso,
            } satisfies StoredSkuEntry);
          }
          catalogStore.put({
            key: `catalog:${uid}`,
            uid,
            kind: 'pos_catalog_meta',
            value: {
              customers: cat.customers || [],
              etimsConfig: cat.etimsConfig || null,
              updatedAt: cat.updatedAt || nowIso,
            },
            updated_at: cat.updatedAt || nowIso,
          } satisfies StoredCatalogEntry);
        } else if (key.startsWith('erp_closed:')) {
          const parts = key.split(':');
          const uid = parts[1] || 'default';
          catalogStore.put({
            key,
            uid,
            kind: 'erp_closed',
            value: val,
            updated_at: nowIso,
          } satisfies StoredCatalogEntry);
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function migrateLegacyLocalStorageOnce(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    const db = await openOfflineIdb();
    if (!db) return;

    await migrateLegacyV1KvStore(db);

    const existingMarker = await idbGet<StoredCatalogEntry>(
      'catalog_cache',
      LEGACY_MIGRATION_META_KEY
    );

    const ls = typeof window.localStorage !== 'undefined' ? window.localStorage : null;
    if (!ls) return;

    const keysToRemove: string[] = [];
    const nowIso = new Date().toISOString();

    for (let i = 0; i < ls.length; i += 1) {
      const k = ls.key(i);
      if (!k) continue;

      try {
        if (k.startsWith(LEGACY_PREFIXES.cacheV2) || k.startsWith(LEGACY_PREFIXES.cacheV1)) {
          const uid = k.startsWith(LEGACY_PREFIXES.cacheV2)
            ? k.slice(LEGACY_PREFIXES.cacheV2.length)
            : k.slice(LEGACY_PREFIXES.cacheV1.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw) as Partial<AccountLocalCache>;
            const normalized = normalizeAccountCacheShape(parsed);
            memAccountCache.set(uid, normalized);
            await idbPut('catalog_cache', {
              key: `account:${uid}`,
              uid,
              kind: 'account_cache',
              value: {
                ...normalized,
                base: stripStaticProducts(normalized.base),
                local: stripStaticProducts(normalized.local),
              },
              updated_at: nowIso,
            } satisfies StoredCatalogEntry);

            if (
              normalized.marketPrices.length > 0 ||
              normalized.marketAds.length > 0 ||
              normalized.vendorListings.length > 0
            ) {
              await idbPut('price_cache', {
                key: `market:${uid}`,
                uid,
                value: {
                  marketRev: normalized.marketRev,
                  marketPrices: normalized.marketPrices,
                  marketAds: normalized.marketAds,
                  vendorRev: normalized.vendorRev,
                  vendorListings: normalized.vendorListings,
                },
                updated_at: nowIso,
              } satisfies StoredPriceEntry);
            }
          }
          keysToRemove.push(k);
        } else if (k.startsWith(LEGACY_PREFIXES.location)) {
          const uid = k.slice(LEGACY_PREFIXES.location.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw) as ConsumerLocationPreference;
            memLocationCache.set(uid, parsed);
            await idbPut('catalog_cache', {
              key: `location:${uid}`,
              uid,
              kind: 'consumer_location',
              value: parsed,
              updated_at: nowIso,
            } satisfies StoredCatalogEntry);
          }
          keysToRemove.push(k);
        } else if (k.startsWith(LEGACY_PREFIXES.posQueue)) {
          const uid = k.slice(LEGACY_PREFIXES.posQueue.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const deduped = deduplicateSalesByUuid(
                (parsed as OfflinePosSaleRecord[]).map((row) => normalizePosSaleRecord(uid, row))
              );
              memSalesQueue.set(uid, deduped);
              await idbPutMany('sales_queue', deduped);
            }
          }
          keysToRemove.push(k);
        } else if (k.startsWith(LEGACY_PREFIXES.posCatalog)) {
          const uid = k.slice(LEGACY_PREFIXES.posCatalog.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw) as Partial<CachedPosWorkspaceCatalog>;
            if (Array.isArray(parsed.skus)) {
              const catalogObj: CachedPosWorkspaceCatalog = {
                skus: parsed.skus.slice(0, 5000),
                customers: Array.isArray(parsed.customers) ? parsed.customers.slice(0, 500) : [],
                etimsConfig: parsed.etimsConfig || null,
                updatedAt:
                  typeof parsed.updatedAt === 'string' ? parsed.updatedAt : nowIso,
              };
              memPosCatalog.set(uid, catalogObj);
              await idbPutMany(
                'skus',
                catalogObj.skus.map(
                  (sku): StoredSkuEntry => ({
                    cache_key: `${uid}:${sku.id}`,
                    uid,
                    sku_id: sku.id,
                    sku,
                    updated_at: catalogObj.updatedAt,
                  })
                )
              );
              await idbPut('catalog_cache', {
                key: `catalog:${uid}`,
                uid,
                kind: 'pos_catalog_meta',
                value: {
                  customers: catalogObj.customers,
                  etimsConfig: catalogObj.etimsConfig,
                  updatedAt: catalogObj.updatedAt,
                },
                updated_at: catalogObj.updatedAt,
              } satisfies StoredCatalogEntry);
            }
          }
          keysToRemove.push(k);
        } else if (k.startsWith(LEGACY_PREFIXES.posHardware)) {
          const uid = k.slice(LEGACY_PREFIXES.posHardware.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              memHardwarePeripherals.set(uid, parsed);
              await idbPut('pos_hardware', {
                key: `peripherals:${uid}`,
                uid,
                kind: 'peripherals',
                value: parsed,
                updated_at: nowIso,
              } satisfies StoredHardwareEntry);
            }
          }
          keysToRemove.push(k);
        } else if (k === LEGACY_PREFIXES.marketplaceCart) {
          const raw = ls.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              memMarketplaceCart = parsed as MarketplaceCartEntry[];
              await idbPut('catalog_cache', {
                key: 'marketplace_cart',
                uid: '__global__',
                kind: 'marketplace_cart',
                value: memMarketplaceCart,
                updated_at: nowIso,
              } satisfies StoredCatalogEntry);
            }
          }
          keysToRemove.push(k);
        } else if (k.startsWith('maze_offline_license_')) {
          const uid = k.slice('maze_offline_license_'.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const parsed = JSON.parse(raw);
            memOfflineLicenses.set(uid, parsed);
            await idbPut('catalog_cache', {
              key: `offline_license:${uid}`,
              uid,
              kind: 'offline_license',
              value: parsed,
              updated_at: nowIso,
            } satisfies StoredCatalogEntry);
          }
          keysToRemove.push(k);
        } else if (k.startsWith('maze_license_last_seen_')) {
          const uid = k.slice('maze_license_last_seen_'.length);
          const raw = ls.getItem(k);
          if (uid && raw) {
            const ms = Number(raw) || 0;
            memLicenseLastSeenMs.set(uid, ms);
            await idbPut('catalog_cache', {
              key: `license_last_seen:${uid}`,
              uid,
              kind: 'license_last_seen',
              value: ms,
              updated_at: nowIso,
            } satisfies StoredCatalogEntry);
          }
          keysToRemove.push(k);
        }
      } catch {
        keysToRemove.push(k);
      }
    }

    for (const k of keysToRemove) {
      try {
        ls.removeItem(k);
      } catch {
        // ignore
      }
    }

    if (!existingMarker || keysToRemove.length > 0) {
      await idbPut('catalog_cache', {
        key: LEGACY_MIGRATION_META_KEY,
        uid: '__system__',
        kind: 'migration_meta',
        value: { migratedAt: nowIso, clearedKeys: keysToRemove.length },
        updated_at: nowIso,
      } satisfies StoredCatalogEntry);
    }

    emitCacheChange();
  })();

  return migrationPromise;
}

export async function hydrateLocalCacheForUser(uid: string): Promise<void> {
  if (!uid || typeof window === 'undefined') return;
  await migrateLegacyLocalStorageOnce();

  const [acctRow, locRow, skuRows, catMetaRow, salesRows, receiptRows, priceRows, hwRows, syncMetaRow, cartRow, licRow, licSeenRow] =
    await Promise.all([
      idbGet<StoredCatalogEntry>('catalog_cache', `account:${uid}`),
      idbGet<StoredCatalogEntry>('catalog_cache', `location:${uid}`),
      idbGetAllByUid<StoredSkuEntry>('skus', uid),
      idbGet<StoredCatalogEntry>('catalog_cache', `catalog:${uid}`),
      idbGetAllByUid<OfflinePosSaleRecord>('sales_queue', uid),
      idbGetAllByUid<OfflineReceiptQueueItem>('receipts_queue', uid),
      idbGetAllByUid<StoredPriceEntry>('price_cache', uid),
      idbGetAllByUid<StoredHardwareEntry>('pos_hardware', uid),
      idbGet<StoredCatalogEntry>('catalog_cache', `sync_meta:${uid}`),
      idbGet<StoredCatalogEntry>('catalog_cache', 'marketplace_cart'),
      idbGet<StoredCatalogEntry>('catalog_cache', `offline_license:${uid}`),
      idbGet<StoredCatalogEntry>('catalog_cache', `license_last_seen:${uid}`),
    ]);

  if (acctRow && acctRow.value && typeof acctRow.value === 'object') {
    memAccountCache.set(uid, normalizeAccountCacheShape(acctRow.value as Partial<AccountLocalCache>));
  }

  if (locRow && locRow.value && typeof locRow.value === 'object') {
    memLocationCache.set(uid, locRow.value as ConsumerLocationPreference);
  }

  if (skuRows.length > 0 || (catMetaRow && catMetaRow.value)) {
    const meta = (catMetaRow?.value || {}) as {
      customers?: string[];
      etimsConfig?: EtimsVendorConfig | null;
      updatedAt?: string;
    };
    memPosCatalog.set(uid, {
      skus: skuRows.map((r) => r.sku),
      customers: Array.isArray(meta.customers) ? meta.customers : [],
      etimsConfig: meta.etimsConfig || null,
      updatedAt: meta.updatedAt || catMetaRow?.updated_at || new Date().toISOString(),
    });
  }

  if (salesRows.length > 0) {
    const sorted = deduplicateSalesByUuid(
      salesRows
        .map((r) => normalizePosSaleRecord(uid, r))
        .filter((r) => r.status !== 'synced')
    ).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    memSalesQueue.set(uid, sorted);
  }

  if (receiptRows.length > 0) {
    memReceiptsQueue.set(
      uid,
      receiptRows
        .filter((r) => r.status !== 'synced')
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    );
  }

  for (const pr of priceRows) {
    memPriceCache.set(pr.key, pr);
  }

  for (const hw of hwRows) {
    if (hw.kind === 'peripherals' && Array.isArray(hw.value)) {
      memHardwarePeripherals.set(uid, hw.value);
    } else if (hw.kind === 'device_registration' && hw.value && typeof hw.value === 'object') {
      memDeviceRegistrations.set(uid, hw.value as RegisteredPosDevice);
    }
  }

  if (syncMetaRow && syncMetaRow.value && typeof syncMetaRow.value === 'object') {
    const lastSyncAt = (syncMetaRow.value as { lastSyncAt?: string | null }).lastSyncAt ?? null;
    memSyncLastAt.set(uid, lastSyncAt);
  }

  if (cartRow && Array.isArray(cartRow.value)) {
    memMarketplaceCart = cartRow.value as MarketplaceCartEntry[];
  }

  if (licRow && licRow.value && typeof licRow.value === 'object') {
    memOfflineLicenses.set(uid, licRow.value);
  }

  if (licSeenRow && typeof licSeenRow.value === 'number') {
    memLicenseLastSeenMs.set(uid, licSeenRow.value);
  }

  emitCacheChange();
}

if (typeof window !== 'undefined') {
  void migrateLegacyLocalStorageOnce();
}

// ---------- Account Cache ----------

export function loadAccountCache(uid: string): AccountLocalCache {
  if (!uid || typeof window === 'undefined') return emptyAccountCache();
  const cached = memAccountCache.get(uid);
  if (cached) return cached;
  void hydrateLocalCacheForUser(uid);
  return emptyAccountCache();
}

export async function loadAccountCacheAsync(uid: string): Promise<AccountLocalCache> {
  if (!uid || typeof window === 'undefined') return emptyAccountCache();
  await hydrateLocalCacheForUser(uid);
  return memAccountCache.get(uid) ?? emptyAccountCache();
}

export function saveAccountCache(uid: string, cache: AccountLocalCache): void {
  if (!uid || typeof window === 'undefined') return;
  memAccountCache.set(uid, cache);
  const nowIso = new Date().toISOString();
  const compact = {
    ...cache,
    base: stripStaticProducts(cache.base),
    local: stripStaticProducts(cache.local),
  };
  void idbPut('catalog_cache', {
    key: `account:${uid}`,
    uid,
    kind: 'account_cache',
    value: compact,
    updated_at: nowIso,
  } satisfies StoredCatalogEntry);

  if (
    cache.marketPrices.length > 0 ||
    cache.marketAds.length > 0 ||
    cache.vendorListings.length > 0
  ) {
    const priceEntry: StoredPriceEntry = {
      key: `market:${uid}`,
      uid,
      value: {
        marketRev: cache.marketRev,
        marketPrices: cache.marketPrices,
        marketAds: cache.marketAds,
        vendorRev: cache.vendorRev,
        vendorListings: cache.vendorListings,
      },
      updated_at: nowIso,
    };
    memPriceCache.set(priceEntry.key, priceEntry);
    void idbPut('price_cache', priceEntry);
  }
}

export function clearAccountCache(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  memAccountCache.delete(uid);
  void idbDelete('catalog_cache', `account:${uid}`);
  void idbDelete('price_cache', `market:${uid}`);
}

// ---------- Consumer Location ----------

export function loadConsumerLocation(uid: string): ConsumerLocationPreference | null {
  if (!uid || typeof window === 'undefined') return null;
  if (memLocationCache.has(uid)) {
    return memLocationCache.get(uid) ?? null;
  }
  void hydrateLocalCacheForUser(uid);
  return null;
}

export function saveConsumerLocation(uid: string, pref: ConsumerLocationPreference | null): void {
  if (!uid || typeof window === 'undefined') return;
  memLocationCache.set(uid, pref);
  if (!pref) {
    void idbDelete('catalog_cache', `location:${uid}`);
  } else {
    void idbPut('catalog_cache', {
      key: `location:${uid}`,
      uid,
      kind: 'consumer_location',
      value: pref,
      updated_at: new Date().toISOString(),
    } satisfies StoredCatalogEntry);
  }
}

// ---------- Offline POS Sales Queue (Duplicate Prevention by sale_uuid) ----------

export function loadOfflinePosSalesQueue(uid: string): OfflinePosSaleRecord[] {
  if (!uid || typeof window === 'undefined') return [];
  return memSalesQueue.get(uid) ?? [];
}

export async function loadOfflinePosSalesQueueAsync(uid: string): Promise<OfflinePosSaleRecord[]> {
  if (!uid || typeof window === 'undefined') return [];
  await migrateLegacyLocalStorageOnce();
  const rows = await idbGetAllByUid<OfflinePosSaleRecord>('sales_queue', uid);
  const normalized = deduplicateSalesByUuid(
    rows
      .map((r) => normalizePosSaleRecord(uid, r))
      .filter((r) => r.status !== 'synced')
  ).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  memSalesQueue.set(uid, normalized);
  emitCacheChange();
  return normalized;
}

export function saveOfflinePosSalesQueue(uid: string, batches: OfflinePosSaleRecord[]): void {
  if (!uid || typeof window === 'undefined') return;
  const deduped = deduplicateSalesByUuid(
    batches.slice(0, 500).map((r) => normalizePosSaleRecord(uid, r))
  );
  memSalesQueue.set(uid, deduped);
  void idbReplaceUidRecords(
    'sales_queue',
    uid,
    'sale_uuid',
    deduped as unknown as Array<Record<string, unknown>>
  );
  emitCacheChange();
}

export function enqueueOfflineSale(
  uid: string,
  sale: OfflinePosSaleRecord
): { queue: OfflinePosSaleRecord[]; duplicate: boolean } {
  const existing = loadOfflinePosSalesQueue(uid);
  const normalized = normalizePosSaleRecord(uid, {
    ...sale,
    status: sale.status || 'pending',
    attempts: sale.attempts || 0,
  });
  const { records, duplicate } = upsertSaleByUuid(existing, normalized);
  saveOfflinePosSalesQueue(uid, records);
  return { queue: records, duplicate };
}

export function markOfflineSaleSyncAttempt(
  uid: string,
  saleUuid: string,
  outcome: 'synced' | 'failed' | 'pending',
  errorMessage?: string
): void {
  if (!uid || !saleUuid) return;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const existing = loadOfflinePosSalesQueue(uid);

  if (outcome === 'synced') {
    const remaining = existing.filter((r) => r.sale_uuid !== saleUuid);
    memSyncLastAt.set(uid, nowIso);
    void idbPut('catalog_cache', {
      key: `sync_meta:${uid}`,
      uid,
      kind: 'sync_meta',
      value: { lastSyncAt: nowIso },
      updated_at: nowIso,
    } satisfies StoredCatalogEntry);
    saveOfflinePosSalesQueue(uid, remaining);
    return;
  }

  const next = existing.map((r) => {
    if (r.sale_uuid !== saleUuid) return r;
    const nextAttempts = (r.attempts || 0) + 1;
    return {
      ...r,
      status: outcome,
      attempts: nextAttempts,
      next_retry_at: computeNextRetryAtIso(nowMs, nextAttempts),
      last_error: errorMessage || r.last_error,
      updated_at: nowIso,
    };
  });
  saveOfflinePosSalesQueue(uid, next);
}

export function recordOfflineSyncSuccess(uid: string, syncedAtIso = new Date().toISOString()): void {
  if (!uid || typeof window === 'undefined') return;
  memSyncLastAt.set(uid, syncedAtIso);
  void idbPut('catalog_cache', {
    key: `sync_meta:${uid}`,
    uid,
    kind: 'sync_meta',
    value: { lastSyncAt: syncedAtIso },
    updated_at: syncedAtIso,
  } satisfies StoredCatalogEntry);
  emitCacheChange();
}

// ---------- Receipts Queue Store ----------

export function loadOfflineReceiptsQueue(uid: string): OfflineReceiptQueueItem[] {
  if (!uid || typeof window === 'undefined') return [];
  return memReceiptsQueue.get(uid) ?? [];
}

export async function loadOfflineReceiptsQueueAsync(
  uid: string
): Promise<OfflineReceiptQueueItem[]> {
  if (!uid || typeof window === 'undefined') return [];
  await migrateLegacyLocalStorageOnce();
  const rows = await idbGetAllByUid<OfflineReceiptQueueItem>('receipts_queue', uid);
  const pending = rows
    .filter((r) => r.status !== 'synced')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  memReceiptsQueue.set(uid, pending);
  emitCacheChange();
  return pending;
}

export function enqueueOfflineReceipt(uid: string, receipt: OfflineReceiptQueueItem): void {
  if (!uid || typeof window === 'undefined') return;
  const current = memReceiptsQueue.get(uid) ?? [];
  const filtered = current.filter(
    (r) => r.receipt_id !== receipt.receipt_id && r.sale_uuid !== receipt.sale_uuid
  );
  const next = [receipt, ...filtered].slice(0, 500);
  memReceiptsQueue.set(uid, next);
  void idbPut('receipts_queue', receipt);
  emitCacheChange();
}

export function markOfflineReceiptSynced(uid: string, receiptId: string): void {
  if (!uid || !receiptId || typeof window === 'undefined') return;
  const current = memReceiptsQueue.get(uid) ?? [];
  const next = current.filter((r) => r.receipt_id !== receiptId);
  memReceiptsQueue.set(uid, next);
  void idbDelete('receipts_queue', receiptId);
  emitCacheChange();
}

// ---------- Sync Status Object { pending, failed, lastSyncAt } ----------

export function getOfflineSyncStatus(uid: string): OfflineSyncStatus {
  const sales = memSalesQueue.get(uid) ?? [];
  const receipts = memReceiptsQueue.get(uid) ?? [];
  const lastSyncAt = memSyncLastAt.get(uid) ?? null;
  return computeOfflineSyncStatus(sales, receipts, lastSyncAt);
}

// ---------- SKUs & Catalog Cache Stores ----------

export function loadCachedPosCatalog(uid: string): CachedPosWorkspaceCatalog | null {
  if (!uid || typeof window === 'undefined') return null;
  return memPosCatalog.get(uid) ?? null;
}

export async function loadCachedPosCatalogAsync(
  uid: string
): Promise<CachedPosWorkspaceCatalog | null> {
  if (!uid || typeof window === 'undefined') return null;
  await migrateLegacyLocalStorageOnce();
  const [skuRows, metaRow] = await Promise.all([
    idbGetAllByUid<StoredSkuEntry>('skus', uid),
    idbGet<StoredCatalogEntry>('catalog_cache', `catalog:${uid}`),
  ]);
  if (skuRows.length === 0 && !metaRow) return memPosCatalog.get(uid) ?? null;
  const meta = (metaRow?.value || {}) as {
    customers?: string[];
    etimsConfig?: EtimsVendorConfig | null;
    updatedAt?: string;
  };
  const payload: CachedPosWorkspaceCatalog = {
    skus: skuRows.map((r) => r.sku),
    customers: Array.isArray(meta.customers) ? meta.customers : [],
    etimsConfig: meta.etimsConfig || null,
    updatedAt: meta.updatedAt || metaRow?.updated_at || new Date().toISOString(),
  };
  memPosCatalog.set(uid, payload);
  return payload;
}

export function saveCachedPosCatalog(uid: string, data: CachedPosWorkspaceCatalog): void {
  if (!uid || typeof window === 'undefined') return;
  const updatedAt = data.updatedAt || new Date().toISOString();
  const payload: CachedPosWorkspaceCatalog = {
    skus: (data.skus || []).slice(0, 5000),
    customers: (data.customers || []).slice(0, 500),
    etimsConfig: data.etimsConfig || null,
    updatedAt,
  };
  memPosCatalog.set(uid, payload);

  const skuEntries: StoredSkuEntry[] = payload.skus.map((sku) => ({
    cache_key: `${uid}:${sku.id}`,
    uid,
    sku_id: sku.id,
    sku,
    updated_at: updatedAt,
  }));

  void idbReplaceUidRecords(
    'skus',
    uid,
    'cache_key',
    skuEntries as unknown as Array<Record<string, unknown>>
  );
  void idbPut('catalog_cache', {
    key: `catalog:${uid}`,
    uid,
    kind: 'pos_catalog_meta',
    value: {
      customers: payload.customers,
      etimsConfig: payload.etimsConfig,
      updatedAt,
    },
    updated_at: updatedAt,
  } satisfies StoredCatalogEntry);
  void enforceCacheEvictionPolicy();
}

// ---------- Price Cache Store ----------

export async function savePriceCacheEntry<T>(uid: string, key: string, value: T): Promise<void> {
  if (!uid || !key || typeof window === 'undefined') return;
  const entry: StoredPriceEntry = {
    key: `${uid}:${key}`,
    uid,
    value,
    updated_at: new Date().toISOString(),
  };
  memPriceCache.set(entry.key, entry);
  await idbPut('price_cache', entry);
  void enforceCacheEvictionPolicy();
}

export async function loadPriceCacheEntryAsync<T>(uid: string, key: string): Promise<T | null> {
  if (!uid || !key || typeof window === 'undefined') return null;
  const fullKey = `${uid}:${key}`;
  const mem = memPriceCache.get(fullKey);
  if (mem) return mem.value as T;
  const row = await idbGet<StoredPriceEntry>('price_cache', fullKey);
  if (!row) return null;
  memPriceCache.set(fullKey, row);
  return row.value as T;
}

// ---------- POS Hardware & Till Device Registration Store ----------

export function loadPosHardwarePeripherals<T = unknown>(uid: string): T[] {
  if (!uid || typeof window === 'undefined') return [];
  const cached = memHardwarePeripherals.get(uid);
  if (cached) return cached as T[];
  void hydrateLocalCacheForUser(uid);
  return [];
}

export function savePosHardwarePeripherals<T = unknown>(uid: string, items: T[]): void {
  if (!uid || typeof window === 'undefined') return;
  const trimmed = items.slice(0, 20);
  memHardwarePeripherals.set(uid, trimmed);
  void idbPut('pos_hardware', {
    key: `peripherals:${uid}`,
    uid,
    kind: 'peripherals',
    value: trimmed,
    updated_at: new Date().toISOString(),
  } satisfies StoredHardwareEntry);
}

export function getOrCreatePosDeviceRegistration(
  uid: string,
  defaultLabel?: string,
  branchId = 'main',
  platform = 'web'
): RegisteredPosDevice {
  const existing = memDeviceRegistrations.get(uid);
  const nowIso = new Date().toISOString();
  if (existing && existing.device_id) {
    return {
      ...existing,
      last_seen: nowIso,
    };
  }
  const created: RegisteredPosDevice = {
    device_id: `till_${generateSaleUuid().slice(0, 12)}`,
    business_id: uid,
    branch_id: branchId,
    label: defaultLabel?.trim() || 'POS Till 1',
    platform,
    last_seen: nowIso,
    last_sync_at: memSyncLastAt.get(uid) ?? null,
  };
  memDeviceRegistrations.set(uid, created);
  void idbPut('pos_hardware', {
    key: `device_reg:${uid}`,
    uid,
    kind: 'device_registration',
    value: created,
    updated_at: nowIso,
  } satisfies StoredHardwareEntry);
  return created;
}

export function savePosDeviceRegistration(uid: string, device: RegisteredPosDevice): void {
  if (!uid || typeof window === 'undefined') return;
  memDeviceRegistrations.set(uid, device);
  void idbPut('pos_hardware', {
    key: `device_reg:${uid}`,
    uid,
    kind: 'device_registration',
    value: device,
    updated_at: new Date().toISOString(),
  } satisfies StoredHardwareEntry);
}

// ---------- Closed-Period ERP IndexedDB Cache (Zero-Read Replay) ----------

const ERP_CLOSED_PERIOD_KEY = (uid: string, periodYm: string) => `erp_closed:${uid}:${periodYm}`;

export async function saveClosedErpPeriodCache<T>(
  uid: string,
  periodYm: string,
  payload: T
): Promise<void> {
  if (!uid || !periodYm || typeof window === 'undefined') return;
  const currentYm = new Date().toISOString().slice(0, 7);
  const cachedAt = new Date().toISOString();
  const record = {
    periodYm,
    isClosed: periodYm < currentYm,
    cachedAt,
    payload,
  };
  await idbPut('catalog_cache', {
    key: ERP_CLOSED_PERIOD_KEY(uid, periodYm),
    uid,
    kind: 'erp_closed',
    value: record,
    updated_at: cachedAt,
  } satisfies StoredCatalogEntry);
}

export async function loadClosedErpPeriodCache<T>(
  uid: string,
  periodYm: string
): Promise<{ payload: T; cachedAt: string; isClosed: boolean } | null> {
  if (!uid || !periodYm || typeof window === 'undefined') return null;
  const row = await idbGet<StoredCatalogEntry>(
    'catalog_cache',
    ERP_CLOSED_PERIOD_KEY(uid, periodYm)
  );
  const val = row?.value as
    | { periodYm: string; isClosed: boolean; cachedAt: string; payload: T }
    | undefined;
  if (!val || !val.payload) return null;
  return { payload: val.payload, cachedAt: val.cachedAt, isClosed: Boolean(val.isClosed) };
}

// ---------- Multi-Vendor Marketplace Cart Storage ----------

export function loadMarketplaceCart(): MarketplaceCartEntry[] {
  if (typeof window === 'undefined') return [];
  return memMarketplaceCart;
}

export function saveMarketplaceCart(items: MarketplaceCartEntry[]): void {
  if (typeof window === 'undefined') return;
  memMarketplaceCart = items.slice(0, 120);
  if (!memMarketplaceCart.length) {
    void idbDelete('catalog_cache', 'marketplace_cart');
  } else {
    void idbPut('catalog_cache', {
      key: 'marketplace_cart',
      uid: '__global__',
      kind: 'marketplace_cart',
      value: memMarketplaceCart,
      updated_at: new Date().toISOString(),
    } satisfies StoredCatalogEntry);
  }
}

export function clearMarketplaceCart(): void {
  if (typeof window === 'undefined') return;
  memMarketplaceCart = [];
  void idbDelete('catalog_cache', 'marketplace_cart');
}

// ---------- Storage Quota Estimate & Eviction Policy (Never Evicts Unsynced Sales) ----------

function approxByteSize(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return 512;
  }
}

async function gatherEvictionCandidates(): Promise<{
  candidates: CacheEvictionCandidate[];
  evictableBytes: number;
  protectedBytes: number;
}> {
  const [skus, sales, receipts, catalog, prices, hardware] = await Promise.all([
    idbGetAll<StoredSkuEntry>('skus'),
    idbGetAll<OfflinePosSaleRecord>('sales_queue'),
    idbGetAll<OfflineReceiptQueueItem>('receipts_queue'),
    idbGetAll<StoredCatalogEntry>('catalog_cache'),
    idbGetAll<StoredPriceEntry>('price_cache'),
    idbGetAll<StoredHardwareEntry>('pos_hardware'),
  ]);

  const candidates: CacheEvictionCandidate[] = [];
  let evictableBytes = 0;
  let protectedBytes = 0;

  for (const s of sales) {
    const bytes = approxByteSize(s);
    const unsynced = s.status !== 'synced';
    if (unsynced) protectedBytes += bytes;
    else evictableBytes += bytes;
    candidates.push({
      store: 'sales_queue',
      key: s.sale_uuid,
      approxBytes: bytes,
      updatedAt: s.updated_at || s.created_at || '',
      unsynced,
    });
  }

  for (const r of receipts) {
    const bytes = approxByteSize(r);
    const unsynced = r.status !== 'synced';
    if (unsynced) protectedBytes += bytes;
    else evictableBytes += bytes;
    candidates.push({
      store: 'receipts_queue',
      key: r.receipt_id,
      approxBytes: bytes,
      updatedAt: r.updated_at || r.created_at || '',
      unsynced,
    });
  }

  for (const row of prices) {
    const bytes = approxByteSize(row);
    evictableBytes += bytes;
    candidates.push({
      store: 'price_cache',
      key: row.key,
      approxBytes: bytes,
      updatedAt: row.updated_at || '',
      unsynced: false,
    });
  }

  for (const row of catalog) {
    if (
      row.key === LEGACY_MIGRATION_META_KEY ||
      row.key.startsWith('sync_meta:') ||
      row.key.startsWith('account:')
    ) {
      protectedBytes += approxByteSize(row);
      continue;
    }
    const bytes = approxByteSize(row);
    evictableBytes += bytes;
    candidates.push({
      store: 'catalog_cache',
      key: row.key,
      approxBytes: bytes,
      updatedAt: row.updated_at || '',
      unsynced: false,
    });
  }

  for (const row of skus) {
    const bytes = approxByteSize(row);
    evictableBytes += bytes;
    candidates.push({
      store: 'skus',
      key: row.cache_key,
      approxBytes: bytes,
      updatedAt: row.updated_at || '',
      unsynced: false,
    });
  }

  for (const row of hardware) {
    protectedBytes += approxByteSize(row);
  }

  return { candidates, evictableBytes, protectedBytes };
}

export async function estimateCacheStorageQuota(): Promise<StorageQuotaEstimate> {
  const { evictableBytes, protectedBytes } = await gatherEvictionCandidates();
  const localTotalBytes = evictableBytes + protectedBytes;

  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const est = await navigator.storage.estimate();
      const quotaBytes = Math.max(1, Number(est.quota || DEFAULT_FALLBACK_QUOTA_BYTES));
      const usageBytes = Math.max(localTotalBytes, Number(est.usage || 0));
      return {
        usageBytes,
        quotaBytes,
        usageRatio: Math.min(1, usageBytes / quotaBytes),
        estimated: true,
        evictableBytes,
        protectedBytes,
      };
    } catch {
      // fall through to local byte calculation
    }
  }

  return {
    usageBytes: localTotalBytes,
    quotaBytes: DEFAULT_FALLBACK_QUOTA_BYTES,
    usageRatio: Math.min(1, localTotalBytes / DEFAULT_FALLBACK_QUOTA_BYTES),
    estimated: false,
    evictableBytes,
    protectedBytes,
  };
}

export async function enforceCacheEvictionPolicy(
  thresholdRatio = 0.85,
  targetRatio = 0.7
): Promise<{ evictedCount: number; freedBytes: number }> {
  const quota = await estimateCacheStorageQuota();
  if (quota.usageRatio < thresholdRatio) {
    return { evictedCount: 0, freedBytes: 0 };
  }
  const { candidates } = await gatherEvictionCandidates();
  const toEvict = selectEvictableCacheEntries({
    usageBytes: quota.usageBytes,
    quotaBytes: quota.quotaBytes,
    thresholdRatio,
    targetRatio,
    candidates,
  });

  if (toEvict.length === 0) {
    return { evictedCount: 0, freedBytes: 0 };
  }

  let freedBytes = 0;
  await Promise.all(
    toEvict.map(async (item) => {
      if (item.store === 'sales_queue' && item.unsynced !== false) return;
      freedBytes += item.approxBytes;
      await idbDelete(item.store, item.key);
      if (item.store === 'price_cache') memPriceCache.delete(item.key);
    })
  );

  return { evictedCount: toEvict.length, freedBytes };
}

export function loadOfflineLicenseCache<T>(uid: string): T | null {
  if (!uid) return null;
  return (memOfflineLicenses.get(uid) as T | undefined) ?? null;
}

export function saveOfflineLicenseCache<T>(uid: string, license: T | null): void {
  if (!uid || typeof window === 'undefined') return;
  if (license === null) {
    memOfflineLicenses.delete(uid);
    void idbDelete('catalog_cache', `offline_license:${uid}`);
  } else {
    memOfflineLicenses.set(uid, license);
    void idbPut('catalog_cache', {
      key: `offline_license:${uid}`,
      uid,
      kind: 'offline_license',
      value: license,
      updated_at: new Date().toISOString(),
    } satisfies StoredCatalogEntry);
  }
  emitCacheChange();
}

export function loadLicenseLastSeenMs(uid: string): number {
  if (!uid) return 0;
  return memLicenseLastSeenMs.get(uid) ?? 0;
}

export function saveLicenseLastSeenMs(uid: string, lastSeenMs: number): void {
  if (!uid || typeof window === 'undefined') return;
  const clean = Number.isFinite(lastSeenMs) ? Math.max(0, lastSeenMs) : 0;
  memLicenseLastSeenMs.set(uid, clean);
  void idbPut('catalog_cache', {
    key: `license_last_seen:${uid}`,
    uid,
    kind: 'license_last_seen',
    value: clean,
    updated_at: new Date().toISOString(),
  } satisfies StoredCatalogEntry);
}

export { OFFLINE_IDB_STORES };
