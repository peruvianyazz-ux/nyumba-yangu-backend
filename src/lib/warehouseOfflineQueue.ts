import {
  computeRetryBackoffMs,
  isRetryDue,
} from '../shared/offlineSync/syncQueue.ts';
import { submitStocktakeCounts } from './warehouseApi.ts';

export interface OfflineStocktakeCountQueueItem {
  offline_count_uuid: string;
  uid: string;
  session_id: string;
  sku_id?: string;
  barcode?: string;
  sku_name?: string;
  counted_qty: number;
  mode: 'SET' | 'INCREMENT';
  reason_code?: string;
  reason_note?: string;
  counted_at: string;
  status: 'queued' | 'failed' | 'synced';
  sync_attempts: number;
  last_attempt_at?: string;
  next_retry_at?: string;
  sync_error?: string;
}

const IDB_DB_NAME = 'maze_pos_offline_db';
const IDB_DB_VERSION = 2;
const STORE_CATALOG = 'catalog_cache';

const memCountQueue = new Map<string, OfflineStocktakeCountQueueItem[]>();

function queueStorageKey(uid: string): string {
  return `sync_meta:wh_count_q:${uid || 'anon'}`;
}

function nextCountUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `offcnt_${crypto.randomUUID()}`;
  }
  return `offcnt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function openSharedOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, IDB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CATALOG)) {
          const store = db.createObjectStore(STORE_CATALOG, { keyPath: 'key' });
          store.createIndex('uid', 'uid', { unique: false });
          store.createIndex('updated_at', 'updated_at', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readQueueFromIdb(uid: string): Promise<OfflineStocktakeCountQueueItem[]> {
  const key = queueStorageKey(uid);
  const db = await openSharedOfflineDb();
  if (!db) {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as OfflineStocktakeCountQueueItem[]) : [];
      } catch {
        return [];
      }
    }
    return memCountQueue.get(uid) || [];
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOG, 'readonly');
      const req = tx.objectStore(STORE_CATALOG).get(key);
      req.onsuccess = () => {
        const row = req.result as { value?: unknown } | undefined;
        const val = Array.isArray(row?.value)
          ? (row!.value as OfflineStocktakeCountQueueItem[])
          : [];
        memCountQueue.set(uid, val);
        resolve(val);
      };
      req.onerror = () => resolve(memCountQueue.get(uid) || []);
    } catch {
      resolve(memCountQueue.get(uid) || []);
    }
  });
}

async function writeQueueToIdb(
  uid: string,
  items: OfflineStocktakeCountQueueItem[]
): Promise<void> {
  memCountQueue.set(uid, items);
  const key = queueStorageKey(uid);
  const db = await openSharedOfflineDb();
  if (!db) {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(key, JSON.stringify(items));
      } catch {
        // ignore quota errors
      }
    }
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOG, 'readwrite');
      tx.objectStore(STORE_CATALOG).put({
        key,
        uid,
        kind: 'warehouse_count_queue',
        value: items,
        updated_at: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getOfflineStocktakeQueue(
  uid: string,
  sessionId?: string
): Promise<OfflineStocktakeCountQueueItem[]> {
  const all = await readQueueFromIdb(uid);
  const active = all.filter((item) => item.status !== 'synced');
  if (!sessionId) return active;
  return active.filter((item) => item.session_id === sessionId);
}

export async function enqueueOfflineStocktakeCount(input: {
  uid: string;
  session_id: string;
  sku_id?: string;
  barcode?: string;
  sku_name?: string;
  counted_qty: number;
  mode: 'SET' | 'INCREMENT';
  reason_code?: string;
  reason_note?: string;
}): Promise<OfflineStocktakeCountQueueItem> {
  const existing = await readQueueFromIdb(input.uid);
  const nowIso = new Date().toISOString();
  const item: OfflineStocktakeCountQueueItem = {
    offline_count_uuid: nextCountUuid(),
    uid: input.uid,
    session_id: input.session_id,
    sku_id: input.sku_id,
    barcode: input.barcode,
    sku_name: input.sku_name,
    counted_qty: Number(input.counted_qty || 0),
    mode: input.mode,
    reason_code: input.reason_code,
    reason_note: input.reason_note,
    counted_at: nowIso,
    status: 'queued',
    sync_attempts: 0,
  };
  const next = [...existing.filter((x) => x.status !== 'synced'), item];
  await writeQueueToIdb(input.uid, next);
  return item;
}

export async function flushOfflineStocktakeQueue(opts: {
  uid: string;
  token?: string | null;
  forceRetry?: boolean;
}): Promise<{
  synced: number;
  remaining: number;
  lastError?: string;
}> {
  const queue = await readQueueFromIdb(opts.uid);
  const pending = queue.filter((item) => item.status !== 'synced');
  if (pending.length === 0) {
    return { synced: 0, remaining: 0 };
  }

  const nowMs = Date.now();
  const dueBySession = new Map<string, OfflineStocktakeCountQueueItem[]>();
  for (const item of pending) {
    if (
      !opts.forceRetry &&
      !isRetryDue(
        {
          next_retry_at: item.next_retry_at,
          status: item.status === 'failed' ? 'failed' : 'pending',
        },
        nowMs
      )
    ) {
      continue;
    }
    const list = dueBySession.get(item.session_id) || [];
    list.push(item);
    dueBySession.set(item.session_id, list);
  }

  if (dueBySession.size === 0) {
    return { synced: 0, remaining: pending.length };
  }

  let synced = 0;
  let lastError: string | undefined;
  const updatedMap = new Map(pending.map((i) => [i.offline_count_uuid, { ...i }]));

  for (const [sessionId, items] of dueBySession.entries()) {
    const batchKey = `wh_q_${sessionId}_${items.map((i) => i.offline_count_uuid.slice(-6)).join('_')}`.slice(
      0,
      120
    );
    try {
      await submitStocktakeCounts(
        sessionId,
        items.map((i) => ({
          sku_id: i.sku_id,
          barcode: i.barcode,
          counted_qty: i.counted_qty,
          mode: i.mode,
          reason_code: i.reason_code,
          reason_note: i.reason_note,
          offline_count_uuid: i.offline_count_uuid,
          counted_at: i.counted_at,
        })),
        opts.token,
        batchKey
      );
      synced += items.length;
      for (const i of items) {
        const cur = updatedMap.get(i.offline_count_uuid);
        if (cur) cur.status = 'synced';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      lastError = msg;
      const attemptAt = new Date().toISOString();
      for (const i of items) {
        const cur = updatedMap.get(i.offline_count_uuid);
        if (cur) {
          cur.sync_attempts += 1;
          cur.status = 'failed';
          cur.last_attempt_at = attemptAt;
          cur.next_retry_at = new Date(
            Date.now() + computeRetryBackoffMs(cur.sync_attempts, 5_000, 300_000)
          ).toISOString();
          cur.sync_error = msg;
        }
      }
    }
  }

  const remainingItems = Array.from(updatedMap.values()).filter(
    (item) => item.status !== 'synced'
  );
  await writeQueueToIdb(opts.uid, remainingItems);

  return {
    synced,
    remaining: remainingItems.length,
    lastError,
  };
}
