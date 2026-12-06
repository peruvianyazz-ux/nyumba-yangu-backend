export type OfflineSyncStoreName =
  | 'skus'
  | 'sales_queue'
  | 'receipts_queue'
  | 'catalog_cache'
  | 'price_cache'
  | 'pos_hardware';

export const OFFLINE_IDB_STORES: readonly OfflineSyncStoreName[] = [
  'skus',
  'sales_queue',
  'receipts_queue',
  'catalog_cache',
  'price_cache',
  'pos_hardware',
] as const;

export type OfflineSyncItemStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OfflineSyncStatus {
  pending: number;
  failed: number;
  lastSyncAt: string | null;
}

export interface StorageQuotaEstimate {
  usageBytes: number;
  quotaBytes: number;
  usageRatio: number;
  estimated: boolean;
  evictableBytes: number;
  protectedBytes: number;
}

export interface CacheEvictionCandidate {
  store: OfflineSyncStoreName;
  key: string;
  approxBytes: number;
  updatedAt: string;
  unsynced?: boolean;
}

export interface RegisteredPosDevice {
  device_id: string;
  business_id?: string;
  branch_id?: string;
  label: string;
  platform: string;
  last_seen: string;
  last_sync_at?: string | null;
}

export interface OfflineReceiptQueueItem {
  receipt_id: string;
  uid: string;
  sale_uuid: string;
  receipt_no: string;
  status: OfflineSyncItemStatus;
  attempts: number;
  next_retry_at: string | null;
  last_error?: string;
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

const EVICTION_STORE_PRIORITY: Record<OfflineSyncStoreName, number> = {
  price_cache: 0,
  catalog_cache: 1,
  skus: 2,
  receipts_queue: 3,
  pos_hardware: 4,
  sales_queue: 5,
};

const BACKOFF_SCHEDULE_MS = [5_000, 15_000, 45_000, 120_000, 300_000, 600_000];

export function computeRetryBackoffMs(
  attempts: number,
  baseMs = 5_000,
  maxMs = 600_000
): number {
  const step = Math.max(0, Math.trunc(Number(attempts || 0)));
  if (baseMs === 5_000 && maxMs === 600_000) {
    return BACKOFF_SCHEDULE_MS[Math.min(step, BACKOFF_SCHEDULE_MS.length - 1)];
  }
  const raw = baseMs * Math.pow(3, Math.min(step, 10));
  return Math.min(maxMs, Math.max(baseMs, Math.round(raw)));
}

export function computeNextRetryAtIso(nowMs: number, attempts: number): string {
  const delayMs = computeRetryBackoffMs(attempts);
  return new Date(nowMs + delayMs).toISOString();
}

export function isRetryDue(
  item: { attempts?: number; next_retry_at?: string | null; status?: OfflineSyncItemStatus },
  nowMs = Date.now()
): boolean {
  if (item.status === 'synced' || item.status === 'syncing') return false;
  if (!item.next_retry_at) return true;
  const parsed = Date.parse(item.next_retry_at);
  if (!Number.isFinite(parsed)) return true;
  return nowMs >= parsed;
}

export function computeOfflineSyncStatus(
  sales: Array<{ status?: OfflineSyncItemStatus }>,
  receipts: Array<{ status?: OfflineSyncItemStatus }>,
  lastSyncAt: string | null
): OfflineSyncStatus {
  let pending = 0;
  let failed = 0;

  for (const s of sales) {
    if (s.status === 'failed') failed += 1;
    else if (s.status !== 'synced') pending += 1;
  }

  for (const r of receipts) {
    if (r.status === 'failed') failed += 1;
    else if (r.status !== 'synced') pending += 1;
  }

  return {
    pending,
    failed,
    lastSyncAt: lastSyncAt || null,
  };
}

export function deduplicateSalesByUuid<T extends { sale_uuid: string }>(records: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const rec of records) {
    const uuid = String(rec.sale_uuid || '').trim();
    if (!uuid || seen.has(uuid)) continue;
    seen.add(uuid);
    out.push(rec);
  }
  return out;
}

export function upsertSaleByUuid<T extends { sale_uuid: string }>(
  existing: T[],
  incoming: T
): { records: T[]; duplicate: boolean } {
  const uuid = String(incoming.sale_uuid || '').trim();
  if (!uuid) {
    return { records: existing, duplicate: true };
  }
  const idx = existing.findIndex((r) => String(r.sale_uuid || '').trim() === uuid);
  if (idx >= 0) {
    const next = [...existing];
    next[idx] = { ...existing[idx], ...incoming };
    return { records: next, duplicate: true };
  }
  return { records: [incoming, ...existing], duplicate: false };
}

export function selectEvictableCacheEntries(opts: {
  usageBytes: number;
  quotaBytes: number;
  thresholdRatio?: number;
  targetRatio?: number;
  candidates: CacheEvictionCandidate[];
}): CacheEvictionCandidate[] {
  const thresholdRatio = opts.thresholdRatio ?? 0.8;
  const targetRatio = opts.targetRatio ?? 0.65;
  const quotaBytes = Math.max(1, Number(opts.quotaBytes || 1));
  const usageBytes = Math.max(0, Number(opts.usageBytes || 0));

  if (usageBytes / quotaBytes < thresholdRatio) {
    return [];
  }

  const targetBytes = Math.floor(quotaBytes * targetRatio);
  let bytesToFree = Math.max(0, usageBytes - targetBytes);
  if (bytesToFree <= 0) return [];

  // Hard invariant: never evict unsynced sales (or any entry in sales_queue unless explicitly synced).
  const eligible = opts.candidates
    .filter((c) => {
      if (c.store === 'sales_queue' && c.unsynced !== false) return false;
      if (c.store === 'receipts_queue' && c.unsynced !== false) return false;
      if (c.unsynced === true) return false;
      return true;
    })
    .sort((a, b) => {
      const prioDiff = EVICTION_STORE_PRIORITY[a.store] - EVICTION_STORE_PRIORITY[b.store];
      if (prioDiff !== 0) return prioDiff;
      return String(a.updatedAt || '').localeCompare(String(b.updatedAt || ''));
    });

  const evicted: CacheEvictionCandidate[] = [];
  for (const item of eligible) {
    if (bytesToFree <= 0) break;
    evicted.push(item);
    bytesToFree -= Math.max(1, item.approxBytes);
  }
  return evicted;
}
