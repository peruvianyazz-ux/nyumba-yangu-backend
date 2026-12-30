import { computeWeightedAverageCost } from '../shared/erpAccounting.ts';
import { currentStaffToken } from './staffSession.ts';
import {
  calculateEtimsLineTax,
  defaultEtimsConfig,
  getEffectiveTaxDetailsForSku,
  getEtimsVerticalDefaults,
} from '../shared/etims.ts';
import {
  MAX_PUSH_MUTATIONS,
  MAX_SYNC_PAGE_LIMIT,
  SYNC_TABLES,
  type PushAppliedDetail,
  type PushConflictDetail,
  type PushMutationInput,
  type SyncTableName,
} from '../shared/businessSync/syncEngine.ts';
import {
  kesToMinor,
  minorToKes,
  normalizeVendorStateToRows,
  type NormalizedB2bOrderLineRow,
  type NormalizedB2bOrderRow,
  type NormalizedRestockLineRow,
  type NormalizedRestockRow,
  type NormalizedSaleLineRow,
  type NormalizedSaleRow,
  type NormalizedSkuRow,
  type NormalizedStockLevelRow,
  type VendorStateMode,
} from '../shared/migration/normalizeVendorState.ts';
import type {
  B2bRestockOrder,
  B2bRestockOrderItem,
  B2bRestockOrderStatus,
  CompactBatchPayload,
  CreditRepaymentRecord,
  EtimsVendorConfig,
  KraTaxTypeCode,
  SaleCaptureMode,
  SalePaymentMethod,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';
import { ApiHttpError, api, assertFrontendApiReady, getStoredToken, resolveApiUrl } from './api.ts';
import { gzipDecompressJsonBase64 } from './compress.ts';
import { syncRows } from './rowSync.ts';

type BusinessStateResponse = Awaited<ReturnType<typeof api.getBusinessState>>;
type BulkSaveSkusResponse = Awaited<ReturnType<typeof api.bulkSaveSkus>>;
type RecordVendorRestocksResponse = Awaited<ReturnType<typeof api.recordVendorRestocks>>;
type ManageVendorRestockResponse = Awaited<ReturnType<typeof api.manageVendorRestock>>;
type ListB2bRestockOrdersResponse = Awaited<ReturnType<typeof api.listB2bRestockOrders>>;
type CreateB2bRestockOrderResponse = Awaited<ReturnType<typeof api.createB2bRestockOrder>>;
type SupplierActionB2bRestockOrderResponse = Awaited<
  ReturnType<typeof api.supplierActionB2bRestockOrder>
>;
type UpdateB2bRestockOrderStatusResponse = Awaited<
  ReturnType<typeof api.updateB2bRestockOrderStatus>
>;
type ReceiveB2bRestockOrderResponse = Awaited<ReturnType<typeof api.receiveB2bRestockOrder>>;
type ResolveB2bShortDeliveryFollowupResponse = Awaited<
  ReturnType<typeof api.resolveB2bShortDeliveryFollowup>
>;
type RecordVendorSalesResponse = Awaited<ReturnType<typeof api.recordVendorSales>>;
type ManageVendorSaleResponse = Awaited<ReturnType<typeof api.manageVendorSale>>;
type SubmitCompactSalesBatchResponse = Awaited<
  ReturnType<typeof api.submitCompactSalesBatch>
>;

type RecordVendorRestocksItems = Parameters<typeof api.recordVendorRestocks>[1];
type ManageVendorRestockPayload = Parameters<typeof api.manageVendorRestock>[1];
type CreateB2bRestockOrderPayload = Parameters<typeof api.createB2bRestockOrder>[1];
type SupplierActionB2bRestockOrderPayload = Parameters<
  typeof api.supplierActionB2bRestockOrder
>[1];
type UpdateB2bRestockOrderStatusPayload = Parameters<typeof api.updateB2bRestockOrderStatus>[1];
type ReceiveB2bRestockOrderPayload = Parameters<typeof api.receiveB2bRestockOrder>[1];
type ResolveB2bShortDeliveryFollowupPayload = Parameters<
  typeof api.resolveB2bShortDeliveryFollowup
>[1];
type RecordVendorSalesItems = Parameters<typeof api.recordVendorSales>[1];
type ManageVendorSalePayload = Parameters<typeof api.manageVendorSale>[1];

export type BusinessStateMetadata = Omit<
  BusinessStateResponse,
  | 'unchanged'
  | 'skus'
  | 'restocks'
  | 'b2b_restock_orders'
  | 'incoming_b2b_orders'
  | 'incoming_b2b_unread_count'
  | 'sales'
>;

export interface BusinessStoreSnapshot {
  business_id: string;
  state_mode: VendorStateMode;
  sync_rev: number;
  hydrated: boolean;
  last_synced_at: string | null;
  metadata: BusinessStateMetadata | null;
  skus: Record<string, NormalizedSkuRow>;
  stock_levels: Record<string, NormalizedStockLevelRow>;
  sales: Record<string, NormalizedSaleRow>;
  sale_lines: Record<string, NormalizedSaleLineRow>;
  restocks: Record<string, NormalizedRestockRow>;
  restock_lines: Record<string, NormalizedRestockLineRow>;
  b2b_orders: Record<string, NormalizedB2bOrderRow>;
  b2b_order_lines: Record<string, NormalizedB2bOrderLineRow>;
}

export interface V2SyncResponse {
  ok: boolean;
  business_id: string;
  state_mode: VendorStateMode;
  since_rev: number;
  sync_rev: number;
  limit: number;
  count: number;
  has_more: boolean;
  next_cursor: string | null;
  changes: Partial<Record<SyncTableName, Record<string, unknown>[]>>;
}

export interface V2PushResponse {
  ok: boolean;
  business_id: string;
  state_mode: VendorStateMode;
  sync_rev: number;
  applied: PushAppliedDetail[];
  conflicts: PushConflictDetail[];
  journal_ids: string[];
}

export interface MigrationProgressSummary {
  business_id: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  phase: SyncTableName;
  cursor_offset: number;
  rows_migrated: number;
  skus_total: number;
  stock_levels_total: number;
  sales_total: number;
  sale_lines_total: number;
  restocks_total: number;
  restock_lines_total: number;
  b2b_orders_total: number;
  b2b_order_lines_total: number;
  source_updated: string | null;
  last_error: string | null;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

export interface MigrationStatusResponse {
  ok: boolean;
  business_id: string;
  state_mode: VendorStateMode;
  vendor_state_updated: string | null;
  progress: MigrationProgressSummary | null;
}

export interface MigrationBackfillResponse {
  ok: boolean;
  business_id: string | null;
  state_mode?: VendorStateMode;
  done: boolean;
  already_completed?: boolean;
  batches_executed?: number;
  max_rows_per_batch?: number;
  progress?: MigrationProgressSummary;
  message?: string;
}

export type BusinessTableRowCounts = Record<SyncTableName, number>;

export interface BusinessUpgradeStep {
  step: 'checking_status' | 'enabling_dual' | 'running_backfill' | 'verifying_counts' | 'enabling_tables' | 'completed';
  message: string;
  progress?: MigrationProgressSummary | null;
}

export interface BusinessUpgradeResult {
  ok: boolean;
  business_id: string;
  previous_state_mode: VendorStateMode;
  state_mode: VendorStateMode;
  already_upgraded: boolean;
  backfill_batches: number;
  verified: boolean;
  blob_counts: BusinessTableRowCounts;
  synced_counts: BusinessTableRowCounts;
  progress: MigrationProgressSummary | null;
}

export class BusinessSyncConflictError extends ApiHttpError {
  conflicts: PushConflictDetail[];
  constructor(message: string, conflicts: PushConflictDetail[]) {
    super(409, message, 'SYNC_CONFLICT');
    this.conflicts = conflicts;
  }
}

const IDB_DB_NAME = 'maze_business_v2_db';
const IDB_SNAPSHOT_STORE = 'snapshots';
const IDB_META_STORE = 'meta';
const SNAPSHOT_STORAGE_PREFIX = 'maze_business_store_v2:';
const FLAG_GLOBAL_KEY = 'maze_biz_v2_sync';
const FLAG_PREFIX = 'maze_biz_v2_sync:';
const UPGRADE_MARKER_PREFIX = 'maze_biz_v2_upgraded:';
const ACTIVE_BIZ_KEY = 'maze_active_business_id_v2';
const DEFAULT_BUSINESS_BUCKET = '__default__';

const memorySnapshots = new Map<string, BusinessStoreSnapshot>();
const memoryMeta = new Map<string, string>();
let activeBusinessIdMemory: string | null = null;
let v2DbPromise: Promise<IDBDatabase | null> | null = null;

function openV2Idb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (v2DbPromise) return v2DbPromise;
  v2DbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_SNAPSHOT_STORE)) {
          db.createObjectStore(IDB_SNAPSHOT_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_META_STORE)) {
          db.createObjectStore(IDB_META_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        v2DbPromise = null;
        resolve(null);
      };
    } catch {
      v2DbPromise = null;
      resolve(null);
    }
  });
  return v2DbPromise;
}

function readMetaMem(key: string): string | null {
  return memoryMeta.get(key) ?? null;
}

function writeMeta(key: string, value: string): void {
  memoryMeta.set(key, value);
  void openV2Idb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).put(value, key);
    } catch {
      // ignore IDB write errors
    }
  });
}

function removeMeta(key: string): void {
  memoryMeta.delete(key);
  void openV2Idb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).delete(key);
    } catch {
      // ignore
    }
  });
}

export async function hydrateBusinessStoreMeta(businessId?: string | null): Promise<void> {
  const db = await openV2Idb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_META_STORE, 'readonly');
      const store = tx.objectStore(IDB_META_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
          memoryMeta.set(cursor.key, cursor.value);
          if (cursor.key === ACTIVE_BIZ_KEY && cursor.value.trim()) {
            activeBusinessIdMemory = cursor.value.trim();
          }
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  if (businessId && businessId.trim()) {
    setActiveBusinessId(businessId.trim());
  }
}

if (typeof window !== 'undefined') {
  void hydrateBusinessStoreMeta();
}

async function idbGetSnapshot(businessId: string): Promise<BusinessStoreSnapshot | null> {
  const db = await openV2Idb();
  if (!db) return null;
  return new Promise<BusinessStoreSnapshot | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readonly');
      const req = tx.objectStore(IDB_SNAPSHOT_STORE).get(`${SNAPSHOT_STORAGE_PREFIX}${businessId}`);
      req.onsuccess = () => resolve((req.result as BusinessStoreSnapshot | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutSnapshot(businessId: string, snapshot: BusinessStoreSnapshot): Promise<void> {
  const db = await openV2Idb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(IDB_SNAPSHOT_STORE).put(snapshot, `${SNAPSHOT_STORAGE_PREFIX}${businessId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function makeUuid(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptySnapshot(businessId: string): BusinessStoreSnapshot {
  return {
    business_id: businessId,
    state_mode: 'json',
    sync_rev: 0,
    hydrated: false,
    last_synced_at: null,
    metadata: null,
    skus: {},
    stock_levels: {},
    sales: {},
    sale_lines: {},
    restocks: {},
    restock_lines: {},
    b2b_orders: {},
    b2b_order_lines: {},
  };
}

function normalizeSnapshotShape(raw: Partial<BusinessStoreSnapshot>, fallbackId: string): BusinessStoreSnapshot {
  const base = emptySnapshot(raw.business_id || fallbackId);
  return {
    business_id: raw.business_id || fallbackId,
    state_mode: raw.state_mode || 'json',
    sync_rev: typeof raw.sync_rev === 'number' && Number.isFinite(raw.sync_rev) ? raw.sync_rev : 0,
    hydrated: Boolean(raw.hydrated),
    last_synced_at: typeof raw.last_synced_at === 'string' ? raw.last_synced_at : null,
    metadata: raw.metadata ?? base.metadata,
    skus: raw.skus && typeof raw.skus === 'object' ? raw.skus : {},
    stock_levels: raw.stock_levels && typeof raw.stock_levels === 'object' ? raw.stock_levels : {},
    sales: raw.sales && typeof raw.sales === 'object' ? raw.sales : {},
    sale_lines: raw.sale_lines && typeof raw.sale_lines === 'object' ? raw.sale_lines : {},
    restocks: raw.restocks && typeof raw.restocks === 'object' ? raw.restocks : {},
    restock_lines: raw.restock_lines && typeof raw.restock_lines === 'object' ? raw.restock_lines : {},
    b2b_orders: raw.b2b_orders && typeof raw.b2b_orders === 'object' ? raw.b2b_orders : {},
    b2b_order_lines:
      raw.b2b_order_lines && typeof raw.b2b_order_lines === 'object' ? raw.b2b_order_lines : {},
  };
}

export function getActiveBusinessId(): string | null {
  if (activeBusinessIdMemory) return activeBusinessIdMemory;
  const stored = readMetaMem(ACTIVE_BIZ_KEY);
  if (stored && stored.trim()) {
    activeBusinessIdMemory = stored.trim();
    return activeBusinessIdMemory;
  }
  return null;
}

export function setActiveBusinessId(businessId: string | null): void {
  const clean = typeof businessId === 'string' && businessId.trim() ? businessId.trim() : null;
  activeBusinessIdMemory = clean;
  if (clean) writeMeta(ACTIVE_BIZ_KEY, clean);
  else removeMeta(ACTIVE_BIZ_KEY);
}

export function isV2BusinessSyncEnabled(businessId?: string | null): boolean {
  const targetBiz = (businessId && businessId.trim()) || getActiveBusinessId();
  if (targetBiz) {
    const perBiz = readMetaMem(`${FLAG_PREFIX}${targetBiz}`);
    if (perBiz === '1' || perBiz === 'true') return true;
    if (perBiz === '0' || perBiz === 'false') return false;
  }
  const globalLocal = readMetaMem(FLAG_GLOBAL_KEY);
  if (globalLocal === '1' || globalLocal === 'true') return true;
  if (globalLocal === '0' || globalLocal === 'false') return false;

  const envVal = (
    import.meta as unknown as { env?: { VITE_BUSINESS_SYNC_V2?: string } }
  ).env?.VITE_BUSINESS_SYNC_V2;
  return envVal === '1' || envVal === 'true';
}

export function setV2BusinessSyncEnabled(
  businessId: string | null | undefined,
  enabled: boolean
): void {
  const clean = businessId && businessId.trim() ? businessId.trim() : null;
  if (clean) {
    writeMeta(`${FLAG_PREFIX}${clean}`, enabled ? '1' : '0');
    setActiveBusinessId(clean);
  } else {
    writeMeta(FLAG_GLOBAL_KEY, enabled ? '1' : '0');
  }
}

export function isBusinessUpgradedToTables(businessId?: string | null): boolean {
  const target = (businessId && businessId.trim()) || getActiveBusinessId();
  if (!target) return false;
  return Boolean(readMetaMem(`${UPGRADE_MARKER_PREFIX}${target}`));
}

async function loadSnapshot(businessId?: string | null): Promise<BusinessStoreSnapshot> {
  const key = (businessId && businessId.trim()) || getActiveBusinessId() || DEFAULT_BUSINESS_BUCKET;
  const mem = memorySnapshots.get(key);
  if (mem) return mem;

  const fromIdb = await idbGetSnapshot(key);
  if (fromIdb) {
    const normalized = normalizeSnapshotShape(fromIdb, key);
    memorySnapshots.set(key, normalized);
    return normalized;
  }

  const created = emptySnapshot(key);
  memorySnapshots.set(key, created);
  return created;
}

export async function getLocalBusinessStoreSnapshot(
  businessId?: string | null
): Promise<BusinessStoreSnapshot> {
  return loadSnapshot(businessId);
}

async function persistSnapshot(snapshot: BusinessStoreSnapshot): Promise<void> {
  const key = snapshot.business_id || DEFAULT_BUSINESS_BUCKET;
  memorySnapshots.set(key, snapshot);
  if (key !== DEFAULT_BUSINESS_BUCKET) {
    setActiveBusinessId(key);
  }
  await idbPutSnapshot(key, snapshot);
}

async function requestV2<T>(
  method: 'GET' | 'POST',
  path: string,
  token: string | null,
  body?: unknown,
  extraHeaders?: Record<string, string>,
  timeoutMs?: number
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  const staffTok = currentStaffToken();
  if (staffTok && !headers['x-store-key']) headers['x-staff-token'] = staffTok;

  const controller =
    typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController !== 'undefined'
      ? new AbortController()
      : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  assertFrontendApiReady();
  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    throw new ApiHttpError(0, 'Unable to reach server — working with your cached copy.');
  } finally {
    if (timer) clearTimeout(timer);
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 409 && Array.isArray(data.conflicts)) {
      throw new BusinessSyncConflictError(
        String(data.error || 'Sync conflict detected — server state refreshed.'),
        data.conflicts as PushConflictDetail[]
      );
    }
    throw new ApiHttpError(
      response.status,
      String(data.error || 'Request failed. Please try again.'),
      typeof data.code === 'string' ? data.code : undefined,
      typeof data.retry_after === 'number' ? data.retry_after : undefined
    );
  }
  return data as T;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function stockKey(skuId: string, branchId = 'main', warehouseId = 'default'): string {
  return `${skuId}\u0000${branchId}\u0000${warehouseId}`;
}

function b2bOrderKey(id: string, direction: 'OUTGOING' | 'INCOMING'): string {
  return `${id}\u0000${direction}`;
}

function applyDeltaRowsToSnapshot(
  snapshot: BusinessStoreSnapshot,
  changes: Partial<Record<SyncTableName, Record<string, unknown>[]>>
): number {
  let count = 0;

  for (const r of changes.vendor_skus || []) {
    const row = r as unknown as NormalizedSkuRow;
    if (row.id) {
      snapshot.skus[row.id] = row;
      count += 1;
    }
  }
  for (const r of changes.vendor_stock_levels || []) {
    const row = r as unknown as NormalizedStockLevelRow;
    if (row.sku_id) {
      snapshot.stock_levels[
        stockKey(row.sku_id, row.branch_id || 'main', row.warehouse_id || 'default')
      ] = row;
      count += 1;
    }
  }
  for (const r of changes.vendor_sales || []) {
    const row = r as unknown as NormalizedSaleRow;
    if (row.id) {
      snapshot.sales[row.id] = row;
      count += 1;
    }
  }
  for (const r of changes.vendor_sale_lines || []) {
    const row = r as unknown as NormalizedSaleLineRow;
    if (row.id) {
      snapshot.sale_lines[row.id] = row;
      count += 1;
    }
  }
  for (const r of changes.vendor_restocks || []) {
    const row = r as unknown as NormalizedRestockRow;
    if (row.id) {
      snapshot.restocks[row.id] = row;
      count += 1;
    }
  }
  for (const r of changes.vendor_restock_lines || []) {
    const row = r as unknown as NormalizedRestockLineRow;
    if (row.id) {
      snapshot.restock_lines[row.id] = row;
      count += 1;
    }
  }
  for (const r of changes.b2b_orders || []) {
    const row = r as unknown as NormalizedB2bOrderRow;
    if (row.id) {
      const dir = row.direction === 'INCOMING' ? 'INCOMING' : 'OUTGOING';
      snapshot.b2b_orders[b2bOrderKey(row.id, dir)] = { ...row, direction: dir };
      count += 1;
    }
  }
  for (const r of changes.b2b_order_lines || []) {
    const row = r as unknown as NormalizedB2bOrderLineRow;
    if (row.id) {
      snapshot.b2b_order_lines[row.id] = row;
      count += 1;
    }
  }

  return count;
}

export function materializeSnapshotCollections(snapshot: BusinessStoreSnapshot): {
  skus: VendorSku[];
  sales: VendorSale[];
  restocks: VendorRestockPurchase[];
  b2b_restock_orders: B2bRestockOrder[];
  incoming_b2b_orders: B2bRestockOrder[];
  incoming_b2b_unread_count: number;
} {
  const stockBySku = new Map<
    string,
    { qty: number; initialQty: number; safetyBuffer: number; reorderLevel: number }
  >();
  for (const lvl of Object.values(snapshot.stock_levels)) {
    if (!lvl || lvl.deleted_at) continue;
    const prev = stockBySku.get(lvl.sku_id) || {
      qty: 0,
      initialQty: 0,
      safetyBuffer: 0,
      reorderLevel: 0,
    };
    stockBySku.set(lvl.sku_id, {
      qty: prev.qty + Number(lvl.qty || 0),
      initialQty: prev.initialQty + Number(lvl.initial_qty || 0),
      safetyBuffer: Math.max(prev.safetyBuffer, Number(lvl.safety_buffer || 0)),
      reorderLevel: Math.max(prev.reorderLevel, Number(lvl.reorder_level || 0)),
    });
  }

  const skus: VendorSku[] = Object.values(snapshot.skus)
    .filter((r) => Boolean(r && !r.deleted_at))
    .map((r) => {
      const lvl = stockBySku.get(r.id);
      const customFields = safeJsonParse<Record<string, string> | undefined>(
        r.custom_fields_json,
        undefined
      );
      return {
        id: r.id,
        sku_code: r.sku_code,
        ...(r.barcode ? { barcode: r.barcode } : {}),
        name: r.name,
        ...(r.brand ? { brand: r.brand } : {}),
        category: r.category,
        unit: r.unit,
        ...(r.canonical_key ? { canonical_key: r.canonical_key } : {}),
        ...(r.specs ? { specs: r.specs } : {}),
        ...(r.item_mode ? { item_mode: r.item_mode } : {}),
        ...(customFields ? { custom_fields: customFields } : {}),
        ...(r.image_url ? { image_url: r.image_url } : {}),
        cost_price: minorToKes(r.cost_price_minor),
        sell_price: minorToKes(r.sell_price_minor),
        ...(r.promo_price_minor !== null
          ? { promo_price: minorToKes(r.promo_price_minor) }
          : {}),
        ...(r.promo_label ? { promo_label: r.promo_label } : {}),
        units_remaining: lvl ? lvl.qty : 0,
        ...(lvl && lvl.safetyBuffer > 0 ? { stock_safety_buffer: lvl.safetyBuffer } : {}),
        ...(lvl ? { initial_stock: lvl.initialQty } : {}),
        reorder_level: lvl ? Math.max(r.reorder_level, lvl.reorderLevel) : r.reorder_level,
        published: Boolean(r.published),
        ...(r.contact_info ? { contact_info: r.contact_info } : {}),
        ...(r.linked_event_id ? { linked_event_id: r.linked_event_id } : {}),
        ...(r.tax_ty_cd ? { tax_ty_cd: r.tax_ty_cd as KraTaxTypeCode } : {}),
        ...(r.tax_override !== null ? { tax_override: Boolean(r.tax_override) } : {}),
        ...(r.item_cls_cd ? { item_cls_cd: r.item_cls_cd } : {}),
        ...(r.kra_item_cd ? { kra_item_cd: r.kra_item_cd } : {}),
        ...(r.pkg_unit_cd ? { pkg_unit_cd: r.pkg_unit_cd } : {}),
        ...(r.qty_unit_cd ? { qty_unit_cd: r.qty_unit_cd } : {}),
        updated: r.updated_at,
      };
    })
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));

  const saleHeaderMap = new Map<string, NormalizedSaleRow>();
  for (const hdr of Object.values(snapshot.sales)) {
    if (hdr && !hdr.deleted_at) {
      saleHeaderMap.set(hdr.id, hdr);
    }
  }

  const linesPerReceipt = new Map<string, NormalizedSaleLineRow[]>();
  for (const ln of Object.values(snapshot.sale_lines)) {
    if (!ln || ln.deleted_at) continue;
    const hdr = saleHeaderMap.get(ln.sale_id);
    if (!hdr) continue;
    const list = linesPerReceipt.get(ln.sale_id) || [];
    list.push(ln);
    linesPerReceipt.set(ln.sale_id, list);
  }

  const sales: VendorSale[] = [];
  for (const [saleId, hdr] of saleHeaderMap.entries()) {
    const lines = linesPerReceipt.get(saleId) || [];
    const creditPayments = safeJsonParse<CreditRepaymentRecord[] | undefined>(
      hdr.credit_payments_json,
      undefined
    );
    const etims = safeJsonParse<VendorSale['etims'] | undefined>(hdr.etims_json, undefined);
    const receiptTotalMinor = lines.reduce((acc, l) => acc + Number(l.total_minor || 0), 0);

    lines.forEach((ln, idx) => {
      const shareRatio =
        receiptTotalMinor > 0
          ? Number(ln.total_minor || 0) / receiptTotalMinor
          : idx === 0
            ? 1
            : 0;
      const isSplit = hdr.payment_method === 'split';
      sales.push({
        id: ln.id,
        receipt_id: ln.sale_id,
        ...(hdr.receipt_no ? { receipt_no: hdr.receipt_no } : {}),
        sku_id: ln.sku_id,
        sku_name: ln.sku_name,
        ...(ln.image_url ? { image_url: ln.image_url } : {}),
        qty: ln.qty,
        unit_price: minorToKes(ln.unit_price_minor),
        ...(ln.catalog_unit_price_minor !== null
          ? { catalog_unit_price: minorToKes(ln.catalog_unit_price_minor) }
          : {}),
        ...(ln.discount_amount_minor > 0
          ? { discount_amount: minorToKes(ln.discount_amount_minor) }
          : {}),
        cost_price: minorToKes(ln.cost_price_minor),
        total: minorToKes(ln.total_minor),
        profit: minorToKes(ln.profit_minor),
        channel: hdr.channel === 'manual' ? 'manual' : 'pos',
        date: hdr.sale_date,
        ...(hdr.created_at ? { created_at: hdr.created_at } : {}),
        ...(hdr.shift_id ? { shift_id: hdr.shift_id } : {}),
        ...(hdr.note ? { note: hdr.note } : {}),
        payment_method: hdr.payment_method as SalePaymentMethod,
        ...(hdr.capture_mode ? { capture_mode: hdr.capture_mode as SaleCaptureMode } : {}),
        ...(hdr.c2b_trans_id ? { c2b_trans_id: hdr.c2b_trans_id } : {}),
        ...(isSplit
          ? {
              cash_amount: minorToKes(Math.round(hdr.cash_amount_minor * shareRatio)),
              mpesa_amount: minorToKes(Math.round(hdr.mpesa_amount_minor * shareRatio)),
              card_amount: minorToKes(Math.round(hdr.card_amount_minor * shareRatio)),
              wallet_amount: minorToKes(Math.round(hdr.wallet_amount_minor * shareRatio)),
              bank_amount: minorToKes(Math.round(hdr.bank_amount_minor * shareRatio)),
            }
          : {}),
        ...(hdr.payment_provider ? { payment_provider: hdr.payment_provider } : {}),
        ...(hdr.payment_reference ? { payment_reference: hdr.payment_reference } : {}),
        ...(hdr.bank_rail ? { bank_rail: hdr.bank_rail as VendorSale['bank_rail'] } : {}),
        ...(hdr.bank_account_id ? { bank_account_id: hdr.bank_account_id } : {}),
        ...(hdr.settlement_status
          ? { settlement_status: hdr.settlement_status as VendorSale['settlement_status'] }
          : {}),
        ...(hdr.customer_name ? { customer_name: hdr.customer_name } : {}),
        ...(hdr.customer_phone ? { customer_phone: hdr.customer_phone } : {}),
        ...(hdr.customer_kra_pin ? { customer_kra_pin: hdr.customer_kra_pin } : {}),
        paid: Boolean(hdr.paid),
        ...(hdr.credit_due_date ? { credit_due_date: hdr.credit_due_date } : {}),
        ...(hdr.credit_paid_amount_minor > 0 && idx === 0
          ? { credit_paid_amount: minorToKes(hdr.credit_paid_amount_minor) }
          : {}),
        ...(hdr.credit_settled_at ? { credit_settled_at: hdr.credit_settled_at } : {}),
        ...(creditPayments && idx === 0 ? { credit_payments: creditPayments } : {}),
        ...(hdr.cashier_id ? { cashier_id: hdr.cashier_id } : {}),
        ...(hdr.cashier_name ? { cashier_name: hdr.cashier_name } : {}),
        ...(ln.tax_ty_cd ? { tax_ty_cd: ln.tax_ty_cd as KraTaxTypeCode } : {}),
        taxable_amount: minorToKes(ln.taxable_amount_minor),
        tax_amount: minorToKes(ln.tax_amount_minor),
        ...(hdr.sale_uuid ? { sale_uuid: hdr.sale_uuid } : {}),
        rcpt_ty_cd: hdr.rcpt_ty_cd === 'R' ? 'R' : 'S',
        ...(hdr.rfd_rsn_cd ? { rfd_rsn_cd: hdr.rfd_rsn_cd as VendorSale['rfd_rsn_cd'] } : {}),
        ...(hdr.refund_restocked !== null
          ? { refund_restocked: Boolean(hdr.refund_restocked) }
          : {}),
        ...(ln.credit_note_of_sale_id
          ? { credit_note_of_sale_id: ln.credit_note_of_sale_id }
          : {}),
        ...(hdr.credit_note_of_receipt_id
          ? { credit_note_of_receipt_id: hdr.credit_note_of_receipt_id }
          : {}),
        ...(etims ? { etims } : {}),
      });
    });
  }
  sales.sort((a, b) =>
    String(b.created_at || b.date || '').localeCompare(String(a.created_at || a.date || ''))
  );

  const restockHeaders = new Map<string, NormalizedRestockRow>();
  for (const r of Object.values(snapshot.restocks)) {
    if (r && !r.deleted_at) restockHeaders.set(r.id, r);
  }

  const restocks: VendorRestockPurchase[] = Object.values(snapshot.restock_lines)
    .filter((ln) => Boolean(ln && !ln.deleted_at))
    .map((ln) => {
      const hdr = restockHeaders.get(ln.restock_id);
      const customFields = safeJsonParse<Record<string, string> | undefined>(
        ln.custom_fields_json,
        undefined
      );
      return {
        id: ln.id,
        ...(ln.sku_id ? { sku_id: ln.sku_id } : {}),
        item_name: ln.item_name,
        supplier: hdr?.supplier || 'Supplier',
        category: ln.category,
        qty: ln.qty,
        unit_cost: minorToKes(ln.unit_cost_minor),
        total_cost: minorToKes(ln.total_cost_minor),
        date: hdr?.restock_date || ln.updated_at.slice(0, 10),
        ...(hdr?.note ? { note: hdr.note } : {}),
        payment_status: hdr?.payment_status === 'credit' ? ('credit' as const) : ('paid' as const),
        paid: hdr ? Boolean(hdr.paid) : true,
        ...(hdr?.expense_mode
          ? { expense_mode: hdr.expense_mode as VendorRestockPurchase['expense_mode'] }
          : {}),
        ...(customFields ? { custom_fields: customFields } : {}),
        ...(ln.tax_ty_cd ? { tax_ty_cd: ln.tax_ty_cd as KraTaxTypeCode } : {}),
        vat_eligible: Boolean(ln.vat_eligible),
        input_vat_amount: minorToKes(ln.input_vat_amount_minor),
        ...(hdr?.supplier_kra_pin ? { supplier_kra_pin: hdr.supplier_kra_pin } : {}),
        ...(hdr?.etims_cu_invc_no ? { etims_cu_invc_no: hdr.etims_cu_invc_no } : {}),
        ...(hdr?.b2b_order_id ? { b2b_order_id: hdr.b2b_order_id } : {}),
        ...(hdr?.po_number ? { po_number: hdr.po_number } : {}),
        ...(ln.ordered_qty !== null ? { ordered_qty: ln.ordered_qty } : {}),
        ...(ln.actual_qty_received !== null ? { actual_qty_received: ln.actual_qty_received } : {}),
        ...(ln.damaged_short_qty !== null ? { damaged_short_qty: ln.damaged_short_qty } : {}),
        short_delivery_flagged: Boolean(ln.short_delivery_flagged),
        short_delivery_resolved: Boolean(ln.short_delivery_resolved),
        ...(ln.short_delivery_note ? { short_delivery_note: ln.short_delivery_note } : {}),
        ...(ln.batch_no ? { batch_no: ln.batch_no } : {}),
        ...(ln.expiry_date ? { expiry_date: ln.expiry_date } : {}),
        ...(ln.wac_before_minor !== null ? { wac_before: minorToKes(ln.wac_before_minor) } : {}),
        ...(ln.wac_after_minor !== null ? { wac_after: minorToKes(ln.wac_after_minor) } : {}),
        ...(hdr?.verified_by ? { verified_by: hdr.verified_by } : {}),
        ...(hdr?.verified_at ? { verified_at: hdr.verified_at } : {}),
      };
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const linesByOrder = new Map<string, B2bRestockOrderItem[]>();
  for (const ln of Object.values(snapshot.b2b_order_lines)) {
    if (!ln || ln.deleted_at) continue;
    const key = b2bOrderKey(ln.order_id, ln.direction === 'INCOMING' ? 'INCOMING' : 'OUTGOING');
    const arr = linesByOrder.get(key) || [];
    arr.push({
      line_id: ln.line_id,
      ...(ln.sku_id ? { sku_id: ln.sku_id } : {}),
      ...(ln.listing_id ? { listing_id: ln.listing_id } : {}),
      item_name: ln.item_name,
      ...(ln.brand ? { brand: ln.brand } : {}),
      category: ln.category,
      unit: ln.unit,
      ...(ln.units_per_case ? { units_per_case: ln.units_per_case } : {}),
      ...(ln.moq !== null ? { moq: ln.moq } : {}),
      ordered_qty: ln.ordered_qty,
      unit_cost: minorToKes(ln.unit_cost_minor),
      ...(ln.sell_price_minor !== null ? { sell_price: minorToKes(ln.sell_price_minor) } : {}),
      ...(ln.actual_qty_received !== null ? { actual_qty_received: ln.actual_qty_received } : {}),
      ...(ln.damaged_short_qty !== null ? { damaged_short_qty: ln.damaged_short_qty } : {}),
      ...(ln.verified_unit_cost_minor !== null
        ? { verified_unit_cost: minorToKes(ln.verified_unit_cost_minor) }
        : {}),
      ...(ln.batch_no ? { batch_no: ln.batch_no } : {}),
      ...(ln.expiry_date ? { expiry_date: ln.expiry_date } : {}),
      ...(ln.short_delivery_flagged ? { short_delivery_flagged: true } : {}),
      ...(ln.short_delivery_note ? { short_delivery_note: ln.short_delivery_note } : {}),
      ...(ln.wac_before_minor !== null ? { wac_before: minorToKes(ln.wac_before_minor) } : {}),
      ...(ln.wac_after_minor !== null ? { wac_after: minorToKes(ln.wac_after_minor) } : {}),
    });
    linesByOrder.set(key, arr);
  }

  const outgoingOrders: B2bRestockOrder[] = [];
  const incomingOrders: B2bRestockOrder[] = [];
  for (const ord of Object.values(snapshot.b2b_orders)) {
    if (!ord || ord.deleted_at) continue;
    const dir = ord.direction === 'INCOMING' ? 'INCOMING' : 'OUTGOING';
    const items = linesByOrder.get(b2bOrderKey(ord.id, dir)) || [];
    const hydrated: B2bRestockOrder = {
      id: ord.id,
      ...(ord.order_code ? { order_code: ord.order_code } : {}),
      po_number: ord.po_number,
      buyer_business_id: ord.buyer_business_id,
      ...(ord.buyer_business_name ? { buyer_business_name: ord.buyer_business_name } : {}),
      ...(ord.buyer_location ? { buyer_location: ord.buyer_location } : {}),
      ...(ord.buyer_phone ? { buyer_phone: ord.buyer_phone } : {}),
      ...(ord.supplier_business_id ? { supplier_business_id: ord.supplier_business_id } : {}),
      supplier_name: ord.supplier_name,
      ...(ord.supplier_contact ? { supplier_contact: ord.supplier_contact } : {}),
      ...(ord.supplier_kra_pin ? { supplier_kra_pin: ord.supplier_kra_pin } : {}),
      ...(ord.supplier_payment_instructions
        ? { supplier_payment_instructions: ord.supplier_payment_instructions }
        : {}),
      ...(ord.fulfillment_type ? { fulfillment_type: ord.fulfillment_type } : {}),
      ...(ord.notes ? { notes: ord.notes } : {}),
      ...(ord.linked_marketplace_order_code
        ? { linked_marketplace_order_code: ord.linked_marketplace_order_code }
        : {}),
      status: ord.status as B2bRestockOrderStatus,
      payment_status: ord.payment_status === 'paid' ? 'paid' : 'credit',
      vat_eligible: Boolean(ord.vat_eligible),
      ...(ord.etims_cu_invc_no ? { etims_cu_invc_no: ord.etims_cu_invc_no } : {}),
      ...(ord.expected_date ? { expected_date: ord.expected_date } : {}),
      ...(ord.accepted_at ? { accepted_at: ord.accepted_at } : {}),
      ...(ord.supplier_modified_at ? { supplier_modified_at: ord.supplier_modified_at } : {}),
      ...(ord.declined_at ? { declined_at: ord.declined_at } : {}),
      ...(ord.decline_reason ? { decline_reason: ord.decline_reason } : {}),
      ...(ord.completed_at ? { completed_at: ord.completed_at } : {}),
      ...(ord.pos_receipt_id ? { pos_receipt_id: ord.pos_receipt_id } : {}),
      ...(ord.pos_receipt_no ? { pos_receipt_no: ord.pos_receipt_no } : {}),
      ...(ord.delivered_by_wholesaler_at
        ? { delivered_by_wholesaler_at: ord.delivered_by_wholesaler_at }
        : {}),
      ...(ord.received_verified_at ? { received_verified_at: ord.received_verified_at } : {}),
      ...(ord.received_verified_by ? { received_verified_by: ord.received_verified_by } : {}),
      short_delivery_flagged: Boolean(ord.short_delivery_flagged),
      short_delivery_resolved: Boolean(ord.short_delivery_resolved),
      ...(ord.short_delivery_note ? { short_delivery_note: ord.short_delivery_note } : {}),
      ...(ord.supplier_followup_status
        ? { supplier_followup_status: ord.supplier_followup_status as 'open' | 'resolved' }
        : {}),
      ...(ord.supplier_followup_note ? { supplier_followup_note: ord.supplier_followup_note } : {}),
      total_ordered_kes: minorToKes(ord.total_ordered_minor),
      ...(ord.total_received_minor !== null
        ? { total_received_kes: minorToKes(ord.total_received_minor) }
        : {}),
      items,
      ...(ord.journal_id ? { journal_id: ord.journal_id } : {}),
      created_at: ord.created_at,
      updated_at: ord.updated_at,
    };
    if (dir === 'INCOMING') incomingOrders.push(hydrated);
    else outgoingOrders.push(hydrated);
  }

  outgoingOrders.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  incomingOrders.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  return {
    skus,
    sales,
    restocks,
    b2b_restock_orders: outgoingOrders,
    incoming_b2b_orders: incomingOrders,
    incoming_b2b_unread_count: incomingOrders.filter((o) => o.status === 'PENDING_SUPPLIER').length,
  };
}

export async function syncV2FromServer(
  token: string | null,
  opts?: {
    businessId?: string | null;
    sinceRev?: number;
    tables?: SyncTableName[];
    resetLocal?: boolean;
  }
): Promise<{
  snapshot: BusinessStoreSnapshot;
  appliedRows: number;
  stateMode: VendorStateMode;
  syncRev: number;
}> {
  let snapshot = opts?.resetLocal
    ? emptySnapshot((opts.businessId && opts.businessId.trim()) || getActiveBusinessId() || DEFAULT_BUSINESS_BUCKET)
    : await loadSnapshot(opts?.businessId);

  const sinceRev = opts?.sinceRev !== undefined ? Math.max(0, Math.trunc(opts.sinceRev)) : snapshot.sync_rev;
  const tablesParam = opts?.tables && opts.tables.length > 0 ? opts.tables.join(',') : undefined;

  let cursor: string | null = null;
  let totalApplied = 0;
  let latestSyncRev = sinceRev;
  let latestStateMode: VendorStateMode = snapshot.state_mode || 'json';
  let resolvedBusinessId = snapshot.business_id;

  for (let page = 0; page < 200; page += 1) {
    const qs = new URLSearchParams();
    qs.set('since_rev', String(sinceRev));
    qs.set('limit', String(MAX_SYNC_PAGE_LIMIT));
    if (tablesParam) qs.set('tables', tablesParam);
    if (cursor) qs.set('cursor', cursor);
    if (opts?.businessId && opts.businessId.trim()) {
      qs.set('business_id', opts.businessId.trim());
    }

    const res = await requestV2<V2SyncResponse>(
      'GET',
      `/api/v2/business/sync?${qs.toString()}`,
      token
    );

    if (res.business_id && res.business_id !== resolvedBusinessId) {
      if (resolvedBusinessId === DEFAULT_BUSINESS_BUCKET) {
        const existingReal = await loadSnapshot(res.business_id);
        snapshot = {
          ...existingReal,
          metadata: snapshot.metadata || existingReal.metadata,
        };
      }
      resolvedBusinessId = res.business_id;
      snapshot.business_id = resolvedBusinessId;
    }

    latestStateMode = res.state_mode || latestStateMode;
    latestSyncRev = Math.max(latestSyncRev, Number(res.sync_rev || 0));
    totalApplied += applyDeltaRowsToSnapshot(snapshot, res.changes || {});

    if (!res.has_more || !res.next_cursor) {
      break;
    }
    cursor = res.next_cursor;
  }

  snapshot.state_mode = latestStateMode;
  snapshot.sync_rev = latestSyncRev;
  if (!opts?.tables || opts.tables.length === SYNC_TABLES.length) {
    snapshot.hydrated = true;
  }
  snapshot.last_synced_at = new Date().toISOString();
  await persistSnapshot(snapshot);

  return {
    snapshot,
    appliedRows: totalApplied,
    stateMode: latestStateMode,
    syncRev: latestSyncRev,
  };
}

function mergeConflictServerRows(
  snapshot: BusinessStoreSnapshot,
  conflicts: PushConflictDetail[]
): void {
  for (const conflict of conflicts) {
    if (!conflict.server_row) continue;
    applyDeltaRowsToSnapshot(snapshot, {
      [conflict.table]: [conflict.server_row],
    });
  }
}

async function pushV2Mutations(
  token: string | null,
  snapshot: BusinessStoreSnapshot,
  mutations: PushMutationInput[],
  timeoutMs?: number,
  extraHeaders?: Record<string, string>
): Promise<{
  snapshot: BusinessStoreSnapshot;
  applied: PushAppliedDetail[];
  journalIds: string[];
}> {
  if (mutations.length === 0) {
    return { snapshot, applied: [], journalIds: [] };
  }

  const beforeRev = snapshot.sync_rev;
  const allApplied: PushAppliedDetail[] = [];
  const allJournals: string[] = [];

  for (let i = 0; i < mutations.length; i += MAX_PUSH_MUTATIONS) {
    const chunk = mutations.slice(i, i + MAX_PUSH_MUTATIONS);
    try {
      const res = await requestV2<V2PushResponse>(
        'POST',
        '/api/v2/business/push',
        token,
        {
          ...(snapshot.business_id !== DEFAULT_BUSINESS_BUCKET
            ? { business_id: snapshot.business_id }
            : {}),
          mutations: chunk,
        },
        extraHeaders,
        timeoutMs
      );
      if (res.business_id && snapshot.business_id === DEFAULT_BUSINESS_BUCKET) {
        snapshot.business_id = res.business_id;
      }
      if (res.conflicts && res.conflicts.length > 0) {
        mergeConflictServerRows(snapshot, res.conflicts);
        await persistSnapshot(snapshot);
        throw new BusinessSyncConflictError(
          'Server rejected stale local rows — synced latest server values.',
          res.conflicts
        );
      }
      allApplied.push(...(res.applied || []));
      allJournals.push(...(res.journal_ids || []));
      snapshot.state_mode = res.state_mode || snapshot.state_mode;
      snapshot.sync_rev = Math.max(snapshot.sync_rev, Number(res.sync_rev || 0));
    } catch (err) {
      if (err instanceof BusinessSyncConflictError) {
        mergeConflictServerRows(snapshot, err.conflicts);
        await persistSnapshot(snapshot);
        await syncV2FromServer(token, {
          businessId: snapshot.business_id !== DEFAULT_BUSINESS_BUCKET ? snapshot.business_id : null,
          sinceRev: beforeRev,
        }).catch(() => {});
      }
      throw err;
    }
  }

  const synced = await syncV2FromServer(token, {
    businessId: snapshot.business_id !== DEFAULT_BUSINESS_BUCKET ? snapshot.business_id : null,
    sinceRev: beforeRev,
  });

  return {
    snapshot: synced.snapshot,
    applied: allApplied,
    journalIds: allJournals,
  };
}

async function ensureHydratedV2Snapshot(token: string | null): Promise<BusinessStoreSnapshot> {
  const cached = await loadSnapshot();
  if (cached.hydrated && cached.business_id !== DEFAULT_BUSINESS_BUCKET) {
    return cached;
  }
  const synced = await syncV2FromServer(token, {
    businessId: cached.business_id !== DEFAULT_BUSINESS_BUCKET ? cached.business_id : null,
    sinceRev: cached.hydrated ? cached.sync_rev : 0,
  });
  return synced.snapshot;
}

function getEffectiveConfig(snapshot: BusinessStoreSnapshot): EtimsVendorConfig {
  return snapshot.metadata?.etims_config || defaultEtimsConfig();
}

export async function upgradeBusinessStateToTables(
  token: string | null,
  opts?: {
    businessId?: string | null;
    branchId?: string;
    onProgress?: (step: BusinessUpgradeStep) => void;
  }
): Promise<BusinessUpgradeResult> {
  const notify = (step: BusinessUpgradeStep) => {
    opts?.onProgress?.(step);
  };

  notify({ step: 'checking_status', message: 'Checking migration status…' });

  const statusQs =
    opts?.businessId && opts.businessId.trim()
      ? `?business_id=${encodeURIComponent(opts.businessId.trim())}`
      : '';
  const initialStatus = await requestV2<MigrationStatusResponse>(
    'GET',
    `/api/v2/migration/status${statusQs}`,
    token
  );
  const businessId = initialStatus.business_id;
  setActiveBusinessId(businessId);
  const previousMode = initialStatus.state_mode || 'json';

  if (previousMode !== 'tables') {
    if (previousMode === 'json') {
      notify({ step: 'enabling_dual', message: 'Switching business write mode to dual…' });
      await requestV2<{ ok: boolean; business_id: string; state_mode: VendorStateMode }>(
        'POST',
        '/api/v2/migration/state-mode',
        token,
        {
          business_id: businessId,
          state_mode: 'dual',
          idempotency_key: makeUuid(`mig_dual_${businessId}`),
        }
      );
    }

    let backfillDone = false;
    let totalBatches = 0;
    let latestProgress: MigrationProgressSummary | null = initialStatus.progress;

    for (let stepIdx = 0; stepIdx < 500; stepIdx += 1) {
      notify({
        step: 'running_backfill',
        message: `Backfilling normalized tables (batch ${stepIdx + 1})…`,
        progress: latestProgress,
      });
      const stepRes = await requestV2<MigrationBackfillResponse>(
        'POST',
        '/api/v2/migration/backfill',
        token,
        {
          business_id: businessId,
          branch_id: opts?.branchId || 'main',
          max_batches: 10,
          idempotency_key: makeUuid(`mig_bf_${businessId}_${stepIdx}`),
        }
      );
      totalBatches += Number(stepRes.batches_executed || 0);
      if (stepRes.progress) latestProgress = stepRes.progress;
      if (stepRes.done) {
        backfillDone = true;
        break;
      }
    }

    if (!backfillDone) {
      throw new Error('Migration backfill exceeded maximum iteration limit without finishing.');
    }

    notify({
      step: 'verifying_counts',
      message: 'Verifying normalized row counts against blob…',
      progress: latestProgress,
    });

    const [blobState, postBackfillStatus, synced] = await Promise.all([
      api.getBusinessState(token),
      requestV2<MigrationStatusResponse>(
        'GET',
        `/api/v2/migration/status?business_id=${encodeURIComponent(businessId)}`,
        token
      ),
      syncV2FromServer(token, {
        businessId,
        sinceRev: 0,
        resetLocal: true,
      }),
    ]);

    if (postBackfillStatus.progress?.status !== 'completed') {
      throw new Error(
        `Backfill status is '${postBackfillStatus.progress?.status || 'unknown'}'; cannot switch to tables.`
      );
    }

    const expectedBundle = normalizeVendorStateToRows({
      businessId,
      branchId: opts?.branchId || 'main',
      state: {
        skus: blobState.skus || [],
        restocks: blobState.restocks || [],
        b2b_restock_orders: blobState.b2b_restock_orders || [],
        incoming_b2b_orders: blobState.incoming_b2b_orders || [],
        sales: blobState.sales || [],
      },
      fallbackTimestamp: new Date().toISOString(),
    });

    const blobCounts: BusinessTableRowCounts = {
      vendor_skus: expectedBundle.skus.length,
      vendor_stock_levels: expectedBundle.stock_levels.length,
      vendor_sales: expectedBundle.sales.length,
      vendor_sale_lines: expectedBundle.sale_lines.length,
      vendor_restocks: expectedBundle.restocks.length,
      vendor_restock_lines: expectedBundle.restock_lines.length,
      b2b_orders: expectedBundle.b2b_orders.length,
      b2b_order_lines: expectedBundle.b2b_order_lines.length,
    };

    const snap = synced.snapshot;
    const syncedCounts: BusinessTableRowCounts = {
      vendor_skus: Object.values(snap.skus).filter((r) => !r.deleted_at).length,
      vendor_stock_levels: Object.values(snap.stock_levels).filter((r) => !r.deleted_at).length,
      vendor_sales: Object.values(snap.sales).filter((r) => !r.deleted_at).length,
      vendor_sale_lines: Object.values(snap.sale_lines).filter((r) => !r.deleted_at).length,
      vendor_restocks: Object.values(snap.restocks).filter((r) => !r.deleted_at).length,
      vendor_restock_lines: Object.values(snap.restock_lines).filter((r) => !r.deleted_at).length,
      b2b_orders: Object.values(snap.b2b_orders).filter((r) => !r.deleted_at).length,
      b2b_order_lines: Object.values(snap.b2b_order_lines).filter((r) => !r.deleted_at).length,
    };

    const mismatches: string[] = [];
    for (const table of SYNC_TABLES) {
      if (blobCounts[table] !== syncedCounts[table]) {
        mismatches.push(`${table}: blob=${blobCounts[table]} tables=${syncedCounts[table]}`);
      }
    }

    if (mismatches.length > 0) {
      throw new Error(
        `Row count verification failed before switching to tables (${mismatches.join('; ')}).`
      );
    }

    notify({
      step: 'enabling_tables',
      message: 'All row counts verified. Switching state_mode to tables…',
      progress: postBackfillStatus.progress,
    });

    await requestV2<{ ok: boolean; business_id: string; state_mode: VendorStateMode }>(
      'POST',
      '/api/v2/migration/state-mode',
      token,
      {
        business_id: businessId,
        state_mode: 'tables',
        idempotency_key: makeUuid(`mig_tables_${businessId}`),
      }
    );

    const { skus: _s, restocks: _r, b2b_restock_orders: _bo, incoming_b2b_orders: _ib, incoming_b2b_unread_count: _iu, sales: _sl, unchanged: _u, ...metadata } =
      blobState;
    snap.metadata = metadata;
    snap.state_mode = 'tables';
    await persistSnapshot(snap);
    setV2BusinessSyncEnabled(businessId, true);
    writeMeta(`${UPGRADE_MARKER_PREFIX}${businessId}`, new Date().toISOString());

    notify({
      step: 'completed',
      message: 'Upgrade to normalized tables complete.',
      progress: postBackfillStatus.progress,
    });

    return {
      ok: true,
      business_id: businessId,
      previous_state_mode: previousMode,
      state_mode: 'tables',
      already_upgraded: false,
      backfill_batches: totalBatches,
      verified: true,
      blob_counts: blobCounts,
      synced_counts: syncedCounts,
      progress: postBackfillStatus.progress,
    };
  }

  // Already in tables mode — hydrate snapshot and verify counts
  const synced = await syncV2FromServer(token, {
    businessId,
    sinceRev: 0,
    resetLocal: true,
  });
  const snap = synced.snapshot;
  const syncedCounts: BusinessTableRowCounts = {
    vendor_skus: Object.values(snap.skus).filter((r) => !r.deleted_at).length,
    vendor_stock_levels: Object.values(snap.stock_levels).filter((r) => !r.deleted_at).length,
    vendor_sales: Object.values(snap.sales).filter((r) => !r.deleted_at).length,
    vendor_sale_lines: Object.values(snap.sale_lines).filter((r) => !r.deleted_at).length,
    vendor_restocks: Object.values(snap.restocks).filter((r) => !r.deleted_at).length,
    vendor_restock_lines: Object.values(snap.restock_lines).filter((r) => !r.deleted_at).length,
    b2b_orders: Object.values(snap.b2b_orders).filter((r) => !r.deleted_at).length,
    b2b_order_lines: Object.values(snap.b2b_order_lines).filter((r) => !r.deleted_at).length,
  };
  setV2BusinessSyncEnabled(businessId, true);
  writeMeta(
    `${UPGRADE_MARKER_PREFIX}${businessId}`,
    readMetaMem(`${UPGRADE_MARKER_PREFIX}${businessId}`) || new Date().toISOString()
  );
  notify({
    step: 'completed',
    message: 'Business already on tables mode; local cache synced.',
    progress: initialStatus.progress,
  });
  return {
    ok: true,
    business_id: businessId,
    previous_state_mode: 'tables',
    state_mode: 'tables',
    already_upgraded: true,
    backfill_batches: 0,
    verified: true,
    blob_counts: syncedCounts,
    synced_counts: syncedCounts,
    progress: initialStatus.progress,
  };
}

export const businessStore = {
  getBusinessState: async (
    token: string | null,
    since?: string
  ): Promise<BusinessStateResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      const res = await api.getBusinessState(token, since);
      if (res.unchanged || !res.rows) return res;
      const rows = await syncRows(res.rows, (position) => api.getBusinessRows(token, position));
      return { ...res, ...rows };
    }

    const cached = await loadSnapshot();
    const isDelta = Boolean(since && cached.hydrated && cached.metadata);

    if (isDelta) {
      try {
        const synced = await syncV2FromServer(token, {
          businessId: cached.business_id !== DEFAULT_BUSINESS_BUCKET ? cached.business_id : null,
          sinceRev: cached.sync_rev,
        });
        if (synced.appliedRows === 0 && synced.syncRev === cached.sync_rev) {
          return {
            unchanged: true,
            state_version: String(synced.syncRev),
          };
        }
        const collections = materializeSnapshotCollections(synced.snapshot);
        return {
          ...(synced.snapshot.metadata || {}),
          ...collections,
          unchanged: false,
          state_version: String(synced.syncRev),
        };
      } catch (err) {
        if (err instanceof ApiHttpError && err.status >= 400) throw err;
        return { unchanged: true, state_version: String(cached.sync_rev) };
      }
    }

    try {
      const [metaRes, synced] = await Promise.all([
        api.getBusinessState(token, undefined),
        syncV2FromServer(token, {
          businessId: cached.business_id !== DEFAULT_BUSINESS_BUCKET ? cached.business_id : null,
          sinceRev: cached.hydrated ? cached.sync_rev : 0,
        }),
      ]);
      const {
        skus: _sk,
        restocks: _rs,
        b2b_restock_orders: _bo,
        incoming_b2b_orders: _ib,
        incoming_b2b_unread_count: _iu,
        sales: _sl,
        unchanged: _uc,
        ...metadata
      } = metaRes;
      synced.snapshot.metadata = metadata;
      await persistSnapshot(synced.snapshot);
      const collections = materializeSnapshotCollections(synced.snapshot);
      return {
        ...metadata,
        ...collections,
        unchanged: false,
        state_version: String(synced.syncRev),
      };
    } catch (err) {
      if (err instanceof ApiHttpError && err.status >= 400) throw err;
      if (cached.hydrated || cached.metadata) {
        const collections = materializeSnapshotCollections(cached);
        return {
          ...(cached.metadata || {}),
          ...collections,
          unchanged: false,
          state_version: String(cached.sync_rev),
        };
      }
      throw err;
    }
  },

  bulkSaveSkus: async (
    token: string | null,
    upserts: Partial<VendorSku>[],
    deleteIds: string[] = []
  ): Promise<BulkSaveSkusResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.bulkSaveSkus(token, upserts, deleteIds);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const mutations: PushMutationInput[] = [];
    const batchKey = makeUuid('sku');

    for (let i = 0; i < upserts.length; i += 1) {
      const item = upserts[i];
      const id = (item.id && String(item.id).trim()) || makeUuid('sku');
      const existingSku = snap.skus[id];
      const existingStock = snap.stock_levels[stockKey(id, 'main', 'default')];
      const skuRev = existingSku ? existingSku.rev : null;
      const stockRev = existingStock ? existingStock.rev : null;

      const name = String(item.name || existingSku?.name || id).trim();
      const category = String(item.category || existingSku?.category || 'General').trim();
      const unit = String(item.unit || existingSku?.unit || 'unit(s)').trim();
      const reorderLevel =
        item.reorder_level !== undefined
          ? Math.max(0, Number(item.reorder_level || 0))
          : existingSku?.reorder_level ?? 0;

      mutations.push({
        idempotency_key: `${batchKey}_u_${i}`,
        table: 'vendor_skus',
        op: 'upsert',
        rev: skuRev,
        row: {
          id,
          branch_id: 'main',
          sku_code: item.sku_code ?? existingSku?.sku_code ?? id,
          barcode: item.barcode !== undefined ? item.barcode || null : existingSku?.barcode ?? null,
          name,
          brand: item.brand !== undefined ? item.brand || null : existingSku?.brand ?? null,
          category,
          unit,
          canonical_key:
            item.canonical_key !== undefined
              ? item.canonical_key || null
              : existingSku?.canonical_key ?? null,
          specs: item.specs !== undefined ? item.specs || null : existingSku?.specs ?? null,
          item_mode:
            item.item_mode !== undefined ? item.item_mode || null : existingSku?.item_mode ?? null,
          custom_fields_json:
            item.custom_fields !== undefined
              ? Object.keys(item.custom_fields).length > 0
                ? JSON.stringify(item.custom_fields)
                : null
              : existingSku?.custom_fields_json ?? null,
          image_url:
            item.image_url !== undefined ? item.image_url || null : existingSku?.image_url ?? null,
          cost_price_minor:
            item.cost_price !== undefined
              ? kesToMinor(item.cost_price)
              : existingSku?.cost_price_minor ?? 0,
          sell_price_minor:
            item.sell_price !== undefined
              ? kesToMinor(item.sell_price)
              : existingSku?.sell_price_minor ?? 0,
          promo_price_minor:
            item.promo_price !== undefined
              ? item.promo_price !== null
                ? kesToMinor(item.promo_price)
                : null
              : existingSku?.promo_price_minor ?? null,
          promo_label:
            item.promo_label !== undefined
              ? item.promo_label || null
              : existingSku?.promo_label ?? null,
          reorder_level: reorderLevel,
          published:
            item.published !== undefined
              ? item.published
                ? 1
                : 0
              : existingSku?.published ?? 1,
          contact_info:
            item.contact_info !== undefined
              ? item.contact_info || null
              : existingSku?.contact_info ?? null,
          linked_event_id:
            item.linked_event_id !== undefined
              ? item.linked_event_id || null
              : existingSku?.linked_event_id ?? null,
          tax_ty_cd:
            item.tax_ty_cd !== undefined ? item.tax_ty_cd || null : existingSku?.tax_ty_cd ?? null,
          tax_override:
            item.tax_override !== undefined
              ? item.tax_override
                ? 1
                : 0
              : existingSku?.tax_override ?? null,
          item_cls_cd:
            item.item_cls_cd !== undefined
              ? item.item_cls_cd || null
              : existingSku?.item_cls_cd ?? null,
          kra_item_cd:
            item.kra_item_cd !== undefined
              ? item.kra_item_cd || null
              : existingSku?.kra_item_cd ?? null,
          pkg_unit_cd:
            item.pkg_unit_cd !== undefined
              ? item.pkg_unit_cd || null
              : existingSku?.pkg_unit_cd ?? null,
          qty_unit_cd:
            item.qty_unit_cd !== undefined
              ? item.qty_unit_cd || null
              : existingSku?.qty_unit_cd ?? null,
        },
      });

      const nextQty =
        item.units_remaining !== undefined
          ? Math.max(0, Number(item.units_remaining || 0))
          : existingStock?.qty ?? 0;
      const nextInitial =
        item.initial_stock !== undefined
          ? Math.max(0, Number(item.initial_stock || 0))
          : existingStock?.initial_qty ?? nextQty;
      const nextBuffer =
        item.stock_safety_buffer !== undefined
          ? Math.max(0, Number(item.stock_safety_buffer || 0))
          : existingStock?.safety_buffer ?? 0;

      mutations.push({
        idempotency_key: `${batchKey}_st_${i}`,
        table: 'vendor_stock_levels',
        op: 'upsert',
        rev: stockRev,
        row: {
          sku_id: id,
          branch_id: 'main',
          warehouse_id: 'default',
          qty: nextQty,
          initial_qty: nextInitial,
          safety_buffer: nextBuffer,
          reorder_level: reorderLevel,
        },
      });
    }

    for (let j = 0; j < deleteIds.length; j += 1) {
      const id = String(deleteIds[j] || '').trim();
      if (!id) continue;
      const existingSku = snap.skus[id];
      const existingStock = snap.stock_levels[stockKey(id, 'main', 'default')];
      if (existingSku) {
        mutations.push({
          idempotency_key: `${batchKey}_d_${j}`,
          table: 'vendor_skus',
          op: 'delete',
          rev: existingSku.rev,
          row: { id },
        });
      }
      if (existingStock) {
        mutations.push({
          idempotency_key: `${batchKey}_dst_${j}`,
          table: 'vendor_stock_levels',
          op: 'delete',
          rev: existingStock.rev,
          row: { sku_id: id, branch_id: 'main', warehouse_id: 'default' },
        });
      }
    }

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    return {
      skus: collections.skus,
      vendor_rev: pushed.snapshot.sync_rev,
      state_version: String(pushed.snapshot.sync_rev),
    };
  },

  recordVendorRestocks: async (
    token: string | null,
    items: RecordVendorRestocksItems,
    date?: string
  ): Promise<RecordVendorRestocksResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.recordVendorRestocks(token, items, date);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const etimsCfg = getEffectiveConfig(snap);
    const restockDate = date || todayIso();
    const mutations: PushMutationInput[] = [];
    const batchKey = makeUuid('rst');

    const pendingStockQty = new Map<string, number>();
    const pendingSkuCostMinor = new Map<string, number>();

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const restockId = makeUuid('rst');
      const qty = Math.max(0, Number(it.qty || 0));
      const unitCostMinor = kesToMinor(it.unit_cost);
      const totalCostMinor = Math.round(qty * unitCostMinor);
      const taxTyCd: KraTaxTypeCode = it.vat_eligible ? it.tax_ty_cd || 'B' : 'D';
      const lineCalc = calculateEtimsLineTax({
        qty,
        unitPrice: it.unit_cost,
        taxTyCd,
        taxInclusive: etimsCfg.prices_tax_inclusive !== false,
      });
      const inputVatMinor =
        it.input_vat_amount !== undefined
          ? kesToMinor(it.input_vat_amount)
          : it.vat_eligible
            ? kesToMinor(lineCalc.taxAmt)
            : 0;

      let resolvedSkuId: string | null = it.sku_id ? String(it.sku_id).trim() : null;
      let wacBeforeMinor: number | null = null;
      let wacAfterMinor: number | null = null;

      if (it.add_to_skus !== false) {
        let matchedSku: NormalizedSkuRow | undefined = resolvedSkuId
          ? snap.skus[resolvedSkuId]
          : undefined;
        if (!matchedSku && !resolvedSkuId) {
          matchedSku = Object.values(snap.skus).find(
            (s) => !s.deleted_at && s.name.trim().toLowerCase() === it.item_name.trim().toLowerCase()
          );
          if (matchedSku) resolvedSkuId = matchedSku.id;
        }

        if (!resolvedSkuId) {
          resolvedSkuId = makeUuid('sku');
        }
        const lvlKey = stockKey(resolvedSkuId, 'main', 'default');
        const existingLvl = snap.stock_levels[lvlKey];
        const prevQty = pendingStockQty.get(resolvedSkuId) ?? existingLvl?.qty ?? 0;
        const prevCostMinor =
          pendingSkuCostMinor.get(resolvedSkuId) ?? matchedSku?.cost_price_minor ?? 0;
        wacBeforeMinor = prevCostMinor;
        const nextWacKes = computeWeightedAverageCost(
          prevQty,
          minorToKes(prevCostMinor),
          qty,
          it.unit_cost
        );
        wacAfterMinor = kesToMinor(nextWacKes);
        const nextQty = prevQty + qty;
        pendingStockQty.set(resolvedSkuId, nextQty);
        pendingSkuCostMinor.set(resolvedSkuId, wacAfterMinor);

        mutations.push({
          idempotency_key: `${batchKey}_sku_${i}`,
          table: 'vendor_skus',
          op: 'upsert',
          rev: matchedSku ? matchedSku.rev : null,
          row: {
            id: resolvedSkuId,
            branch_id: 'main',
            sku_code: matchedSku?.sku_code || `SKU-${resolvedSkuId.slice(-6).toUpperCase()}`,
            name: matchedSku?.name || it.item_name.trim(),
            brand: it.brand ?? matchedSku?.brand ?? null,
            category: it.category || matchedSku?.category || 'General',
            unit: it.unit || matchedSku?.unit || 'unit(s)',
            specs: it.specs ?? matchedSku?.specs ?? null,
            cost_price_minor: wacAfterMinor,
            sell_price_minor:
              it.sell_price !== undefined
                ? kesToMinor(it.sell_price)
                : matchedSku?.sell_price_minor ?? kesToMinor(it.unit_cost),
            reorder_level: matchedSku?.reorder_level ?? 5,
            published: matchedSku ? matchedSku.published : 1,
            tax_ty_cd: matchedSku?.tax_ty_cd ?? taxTyCd,
          },
        });

        mutations.push({
          idempotency_key: `${batchKey}_st_${i}`,
          table: 'vendor_stock_levels',
          op: 'upsert',
          rev: existingLvl ? existingLvl.rev : null,
          row: {
            sku_id: resolvedSkuId,
            branch_id: 'main',
            warehouse_id: 'default',
            qty: nextQty,
            initial_qty: existingLvl ? Math.max(existingLvl.initial_qty, nextQty) : nextQty,
            safety_buffer: existingLvl?.safety_buffer ?? 0,
            reorder_level: existingLvl?.reorder_level ?? matchedSku?.reorder_level ?? 5,
          },
        });
      }

      const paymentStatus = it.payment_status === 'credit' ? 'credit' : 'paid';
      const paid = it.paid !== undefined ? (it.paid ? 1 : 0) : paymentStatus === 'paid' ? 1 : 0;
      const expenseMode =
        it.expense_mode || (it.add_to_skus !== false ? 'resale_stock' : 'service_consumable');

      mutations.push({
        idempotency_key: `${batchKey}_rh_${i}`,
        table: 'vendor_restocks',
        op: 'upsert',
        rev: null,
        row: {
          id: restockId,
          branch_id: 'main',
          supplier: it.supplier.trim() || 'Direct Supplier',
          supplier_kra_pin: it.supplier_kra_pin || null,
          etims_cu_invc_no: it.etims_cu_invc_no || null,
          expense_mode: expenseMode,
          payment_status: paymentStatus,
          paid,
          vat_eligible: it.vat_eligible ? 1 : 0,
          input_vat_amount_minor: inputVatMinor,
          total_cost_minor: totalCostMinor,
          restock_date: restockDate,
          note: it.note || null,
        },
      });

      mutations.push({
        idempotency_key: `${batchKey}_rl_${i}`,
        table: 'vendor_restock_lines',
        op: 'upsert',
        rev: null,
        row: {
          id: restockId,
          restock_id: restockId,
          branch_id: 'main',
          sku_id: resolvedSkuId,
          item_name: it.item_name.trim(),
          category: it.category || 'General',
          qty,
          unit_cost_minor: unitCostMinor,
          total_cost_minor: totalCostMinor,
          tax_ty_cd: taxTyCd,
          vat_eligible: it.vat_eligible ? 1 : 0,
          input_vat_amount_minor: inputVatMinor,
          wac_before_minor: wacBeforeMinor,
          wac_after_minor: wacAfterMinor,
          custom_fields_json:
            it.custom_fields && Object.keys(it.custom_fields).length > 0
              ? JSON.stringify(it.custom_fields)
              : null,
        },
      });
    }

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    return {
      skus: collections.skus,
      restocks: collections.restocks,
      state_version: String(pushed.snapshot.sync_rev),
    };
  },

  manageVendorRestock: async (
    token: string | null,
    payload: ManageVendorRestockPayload
  ): Promise<ManageVendorRestockResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.manageVendorRestock(token, payload);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const line = snap.restock_lines[payload.id];
    const header = snap.restocks[line?.restock_id || payload.id];
    if (!line || !header) {
      throw new ApiHttpError(404, 'Restock record not found in local sync cache.');
    }

    const batchKey = makeUuid('mrst');
    const mutations: PushMutationInput[] = [];

    if (payload.action === 'delete') {
      mutations.push({
        idempotency_key: `${batchKey}_rh`,
        table: 'vendor_restocks',
        op: 'delete',
        rev: header.rev,
        row: { id: header.id },
      });
      mutations.push({
        idempotency_key: `${batchKey}_rl`,
        table: 'vendor_restock_lines',
        op: 'delete',
        rev: line.rev,
        row: { id: line.id, restock_id: line.restock_id },
      });

      if (line.sku_id) {
        const lvl = snap.stock_levels[stockKey(line.sku_id, 'main', 'default')];
        if (lvl) {
          mutations.push({
            idempotency_key: `${batchKey}_st`,
            table: 'vendor_stock_levels',
            op: 'upsert',
            rev: lvl.rev,
            row: {
              ...lvl,
              qty: Math.max(0, lvl.qty - Number(line.qty || 0)),
            },
          });
        }
      }
    } else {
      const nextQty = payload.qty !== undefined ? Math.max(0, Number(payload.qty)) : line.qty;
      const nextUnitCostMinor =
        payload.unit_cost !== undefined ? kesToMinor(payload.unit_cost) : line.unit_cost_minor;
      const nextTotalCostMinor = Math.round(nextQty * nextUnitCostMinor);
      const paymentStatus = payload.payment_status || header.payment_status;
      const paid =
        payload.paid !== undefined
          ? payload.paid
            ? 1
            : 0
          : paymentStatus === 'paid'
            ? 1
            : 0;

      mutations.push({
        idempotency_key: `${batchKey}_rh`,
        table: 'vendor_restocks',
        op: 'upsert',
        rev: header.rev,
        row: {
          ...header,
          supplier: payload.supplier !== undefined ? payload.supplier : header.supplier,
          restock_date: payload.date !== undefined ? payload.date : header.restock_date,
          note: payload.note !== undefined ? payload.note : header.note,
          payment_status: paymentStatus,
          paid,
          total_cost_minor: nextTotalCostMinor,
        },
      });
      mutations.push({
        idempotency_key: `${batchKey}_rl`,
        table: 'vendor_restock_lines',
        op: 'upsert',
        rev: line.rev,
        row: {
          ...line,
          category: payload.category !== undefined ? payload.category : line.category,
          qty: nextQty,
          unit_cost_minor: nextUnitCostMinor,
          total_cost_minor: nextTotalCostMinor,
        },
      });

      const qtyDelta = nextQty - line.qty;
      if (line.sku_id && qtyDelta !== 0) {
        const lvl = snap.stock_levels[stockKey(line.sku_id, 'main', 'default')];
        if (lvl) {
          mutations.push({
            idempotency_key: `${batchKey}_st`,
            table: 'vendor_stock_levels',
            op: 'upsert',
            rev: lvl.rev,
            row: {
              ...lvl,
              qty: Math.max(0, lvl.qty + qtyDelta),
            },
          });
        }
      }
    }

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    return {
      skus: collections.skus,
      restocks: collections.restocks,
      state_version: String(pushed.snapshot.sync_rev),
    };
  },

  listB2bRestockOrders: async (token: string | null): Promise<ListB2bRestockOrdersResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.listB2bRestockOrders(token);
    }

    const cached = await loadSnapshot();
    const synced = await syncV2FromServer(token, {
      businessId: cached.business_id !== DEFAULT_BUSINESS_BUCKET ? cached.business_id : null,
      sinceRev: cached.hydrated ? cached.sync_rev : 0,
      tables: ['b2b_orders', 'b2b_order_lines'],
    });
    const collections = materializeSnapshotCollections(synced.snapshot);
    return {
      ok: true,
      b2b_restock_orders: collections.b2b_restock_orders,
      incoming_b2b_orders: collections.incoming_b2b_orders,
      incoming_unread_count: collections.incoming_b2b_unread_count,
    };
  },

  createB2bRestockOrder: async (
    token: string | null,
    payload: CreateB2bRestockOrderPayload,
    extraHeaders?: Record<string, string>
  ): Promise<CreateB2bRestockOrderResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.createB2bRestockOrder(token, payload, extraHeaders);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const orderId = makeUuid('b2b');
    const nowIso = new Date().toISOString();
    const poNumber =
      payload.po_number ||
      payload.order_code ||
      `PO-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const totalOrderedMinor = payload.items.reduce(
      (sum, it) => sum + Math.round(Number(it.ordered_qty || 0) * kesToMinor(it.unit_cost)),
      0
    );
    const batchKey = makeUuid('cb2b');
    const mutations: PushMutationInput[] = [
      {
        idempotency_key: `${batchKey}_ord`,
        table: 'b2b_orders',
        op: 'upsert',
        rev: null,
        row: {
          id: orderId,
          direction: 'OUTGOING',
          branch_id: 'main',
          order_code: payload.order_code || poNumber,
          po_number: poNumber,
          buyer_business_id:
            snap.business_id !== DEFAULT_BUSINESS_BUCKET ? snap.business_id : 'self',
          buyer_business_name: payload.buyer_business_name || snap.metadata?.profile?.shop_name || null,
          buyer_location: payload.buyer_location || null,
          buyer_phone: payload.buyer_phone || null,
          supplier_business_id: payload.supplier_business_id || null,
          supplier_name: payload.supplier_name,
          supplier_contact: payload.supplier_contact || null,
          supplier_kra_pin: payload.supplier_kra_pin || null,
          fulfillment_type: payload.fulfillment_type || null,
          notes: payload.notes || null,
          linked_marketplace_order_code: payload.linked_marketplace_order_code || null,
          status: payload.status || 'ORDERED',
          payment_status: payload.payment_status || 'credit',
          vat_eligible: payload.vat_eligible ? 1 : 0,
          expected_date: payload.expected_date || null,
          total_ordered_minor: totalOrderedMinor,
          created_at: nowIso,
        },
      },
    ];

    payload.items.forEach((it, idx) => {
      const lineId = it.line_id || `line_${idx + 1}`;
      mutations.push({
        idempotency_key: `${batchKey}_ln_${idx}`,
        table: 'b2b_order_lines',
        op: 'upsert',
        rev: null,
        row: {
          id: `${orderId}:OUTGOING:${lineId}`,
          order_id: orderId,
          direction: 'OUTGOING',
          line_id: lineId,
          branch_id: 'main',
          sku_id: it.sku_id || null,
          listing_id: it.listing_id || null,
          item_name: it.item_name,
          brand: it.brand || null,
          category: it.category || 'General',
          unit: it.unit || 'unit(s)',
          units_per_case: it.units_per_case || null,
          moq: it.moq ?? null,
          ordered_qty: Number(it.ordered_qty || 0),
          unit_cost_minor: kesToMinor(it.unit_cost),
          sell_price_minor: it.sell_price !== undefined ? kesToMinor(it.sell_price) : null,
        },
      });
    });

    const pushed = await pushV2Mutations(token, snap, mutations, undefined, extraHeaders);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    const created = collections.b2b_restock_orders.find((o) => o.id === orderId)!;
    return {
      ok: true,
      order: created,
      b2b_restock_orders: collections.b2b_restock_orders,
      skus: collections.skus,
    };
  },

  supplierActionB2bRestockOrder: async (
    token: string | null,
    payload: SupplierActionB2bRestockOrderPayload
  ): Promise<SupplierActionB2bRestockOrderResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.supplierActionB2bRestockOrder(token, payload);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const existing = snap.b2b_orders[b2bOrderKey(payload.order_id, 'INCOMING')];
    if (!existing) {
      throw new ApiHttpError(404, 'Incoming B2B order not found.');
    }

    const nowIso = new Date().toISOString();
    const batchKey = makeUuid('sb2b');
    const nextStatus: B2bRestockOrderStatus =
      payload.action === 'accept' || payload.action === 'modify'
        ? 'ACCEPTED'
        : payload.action === 'decline'
          ? 'DECLINED'
          : 'COMPLETED';

    const mutations: PushMutationInput[] = [];
    let totalOrderedMinor = existing.total_ordered_minor;

    if (payload.action === 'modify' && Array.isArray(payload.items)) {
      totalOrderedMinor = 0;
      const qtyMap = new Map(payload.items.map((it) => [it.line_id, it.ordered_qty]));
      for (const ln of Object.values(snap.b2b_order_lines)) {
        if (!ln || ln.deleted_at || ln.order_id !== existing.id || ln.direction !== 'INCOMING') {
          continue;
        }
        const updatedQty = qtyMap.has(ln.line_id)
          ? Math.max(0, Number(qtyMap.get(ln.line_id)))
          : ln.ordered_qty;
        totalOrderedMinor += Math.round(updatedQty * ln.unit_cost_minor);
        if (qtyMap.has(ln.line_id)) {
          mutations.push({
            idempotency_key: `${batchKey}_ln_${ln.line_id}`,
            table: 'b2b_order_lines',
            op: 'upsert',
            rev: ln.rev,
            row: {
              ...ln,
              ordered_qty: updatedQty,
            },
          });
        }
      }
    }

    mutations.push({
      idempotency_key: `${batchKey}_ord`,
      table: 'b2b_orders',
      op: 'upsert',
      rev: existing.rev,
      row: {
        ...existing,
        status: nextStatus,
        total_ordered_minor: totalOrderedMinor,
        ...(payload.action === 'accept' || payload.action === 'modify'
          ? { accepted_at: nowIso }
          : {}),
        ...(payload.action === 'modify' ? { supplier_modified_at: nowIso } : {}),
        ...(payload.action === 'decline'
          ? { declined_at: nowIso, decline_reason: payload.decline_reason || null }
          : {}),
        ...(payload.action === 'complete'
          ? {
              completed_at: nowIso,
              delivered_by_wholesaler_at: nowIso,
              pos_receipt_id: payload.pos_receipt_id || existing.pos_receipt_id,
              pos_receipt_no: payload.pos_receipt_no || existing.pos_receipt_no,
              etims_cu_invc_no: payload.etims_cu_invc_no || existing.etims_cu_invc_no,
            }
          : {}),
      },
    });

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    const updated = collections.incoming_b2b_orders.find((o) => o.id === existing.id)!;
    return {
      ok: true,
      order: updated,
      incoming_b2b_orders: collections.incoming_b2b_orders,
      incoming_unread_count: collections.incoming_b2b_unread_count,
    };
  },

  updateB2bRestockOrderStatus: async (
    token: string | null,
    payload: UpdateB2bRestockOrderStatusPayload
  ): Promise<UpdateB2bRestockOrderStatusResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.updateB2bRestockOrderStatus(token, payload);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const existing = snap.b2b_orders[b2bOrderKey(payload.order_id, 'OUTGOING')];
    if (!existing) {
      throw new ApiHttpError(404, 'B2B order not found.');
    }

    const nowIso = new Date().toISOString();
    const pushed = await pushV2Mutations(token, snap, [
      {
        idempotency_key: makeUuid('ub2b'),
        table: 'b2b_orders',
        op: 'upsert',
        rev: existing.rev,
        row: {
          ...existing,
          status: payload.status,
          ...(payload.status === 'DELIVERED' ? { delivered_by_wholesaler_at: nowIso } : {}),
        },
      },
    ]);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    const updated = collections.b2b_restock_orders.find((o) => o.id === existing.id)!;
    return {
      ok: true,
      order: updated,
      b2b_restock_orders: collections.b2b_restock_orders,
      skus: collections.skus,
    };
  },

  receiveB2bRestockOrder: async (
    token: string | null,
    payload: ReceiveB2bRestockOrderPayload
  ): Promise<ReceiveB2bRestockOrderResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.receiveB2bRestockOrder(token, payload);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const order = snap.b2b_orders[b2bOrderKey(payload.order_id, 'OUTGOING')];
    if (!order) {
      throw new ApiHttpError(404, 'B2B order not found.');
    }

    const existingLines = Object.values(snap.b2b_order_lines).filter(
      (ln) => ln && !ln.deleted_at && ln.order_id === order.id && ln.direction === 'OUTGOING'
    );
    const receivedDate = payload.received_date || todayIso();
    const nowIso = new Date().toISOString();
    const batchKey = makeUuid('rb2b');
    const mutations: PushMutationInput[] = [];

    let totalReceivedMinor = 0;
    let anyShort = false;

    const inputByLine = new Map((payload.lines || []).map((l) => [l.line_id, l]));

    for (let i = 0; i < existingLines.length; i += 1) {
      const ordLine = existingLines[i];
      const override = inputByLine.get(ordLine.line_id);
      const actualQty = payload.confirm_all
        ? ordLine.ordered_qty
        : Math.max(0, Number(override?.actual_qty_received ?? ordLine.ordered_qty));
      const damagedShort = payload.confirm_all
        ? 0
        : Math.max(0, Number(override?.damaged_short_qty ?? Math.max(0, ordLine.ordered_qty - actualQty)));
      const unitCostMinor =
        override?.unit_cost !== undefined ? kesToMinor(override.unit_cost) : ordLine.unit_cost_minor;
      const lineTotalMinor = Math.round(actualQty * unitCostMinor);
      totalReceivedMinor += lineTotalMinor;
      const lineShortFlag = actualQty < ordLine.ordered_qty || damagedShort > 0;
      if (lineShortFlag) anyShort = true;

      let skuId = override?.sku_id || ordLine.sku_id;
      let existingSku = skuId ? snap.skus[skuId] : undefined;
      if (!existingSku) {
        existingSku = Object.values(snap.skus).find(
          (s) => !s.deleted_at && s.name.trim().toLowerCase() === ordLine.item_name.trim().toLowerCase()
        );
        if (existingSku) skuId = existingSku.id;
      }
      if (!skuId) skuId = makeUuid('sku');

      const existingLvl = snap.stock_levels[stockKey(skuId, 'main', 'default')];
      const prevQty = existingLvl?.qty ?? 0;
      const wacBeforeMinor = existingSku?.cost_price_minor ?? 0;
      const wacAfterKes = computeWeightedAverageCost(
        prevQty,
        minorToKes(wacBeforeMinor),
        actualQty,
        minorToKes(unitCostMinor)
      );
      const wacAfterMinor = kesToMinor(wacAfterKes);
      const nextQty = prevQty + actualQty;

      if (actualQty > 0) {
        mutations.push({
          idempotency_key: `${batchKey}_sku_${i}`,
          table: 'vendor_skus',
          op: 'upsert',
          rev: existingSku ? existingSku.rev : null,
          row: {
            id: skuId,
            branch_id: 'main',
            sku_code: existingSku?.sku_code || `SKU-${skuId.slice(-6).toUpperCase()}`,
            name: existingSku?.name || ordLine.item_name,
            brand: existingSku?.brand || ordLine.brand || null,
            category: existingSku?.category || ordLine.category || 'General',
            unit: existingSku?.unit || ordLine.unit || 'unit(s)',
            cost_price_minor: wacAfterMinor,
            sell_price_minor:
              override?.sell_price !== undefined
                ? kesToMinor(override.sell_price)
                : existingSku?.sell_price_minor ?? ordLine.sell_price_minor ?? unitCostMinor,
            reorder_level: existingSku?.reorder_level ?? 5,
            published: existingSku ? existingSku.published : 1,
          },
        });
        mutations.push({
          idempotency_key: `${batchKey}_st_${i}`,
          table: 'vendor_stock_levels',
          op: 'upsert',
          rev: existingLvl ? existingLvl.rev : null,
          row: {
            sku_id: skuId,
            branch_id: 'main',
            warehouse_id: 'default',
            qty: nextQty,
            initial_qty: existingLvl ? Math.max(existingLvl.initial_qty, nextQty) : nextQty,
            safety_buffer: existingLvl?.safety_buffer ?? 0,
            reorder_level: existingLvl?.reorder_level ?? existingSku?.reorder_level ?? 5,
          },
        });
      }

      mutations.push({
        idempotency_key: `${batchKey}_bol_${i}`,
        table: 'b2b_order_lines',
        op: 'upsert',
        rev: ordLine.rev,
        row: {
          ...ordLine,
          sku_id: skuId,
          actual_qty_received: actualQty,
          damaged_short_qty: damagedShort,
          verified_unit_cost_minor: unitCostMinor,
          batch_no: override?.batch_no || ordLine.batch_no || null,
          expiry_date: override?.expiry_date || ordLine.expiry_date || null,
          short_delivery_flagged: lineShortFlag ? 1 : 0,
          short_delivery_note: override?.short_delivery_note || ordLine.short_delivery_note || null,
          wac_before_minor: wacBeforeMinor,
          wac_after_minor: wacAfterMinor,
        },
      });

      const vatElig = Boolean(override?.vat_eligible ?? payload.vat_eligible ?? order.vat_eligible);
      const taxTyCd: KraTaxTypeCode = override?.tax_ty_cd || (vatElig ? 'B' : 'D');
      const vatCalc = calculateEtimsLineTax({
        qty: actualQty,
        unitPrice: minorToKes(unitCostMinor),
        taxTyCd,
        taxInclusive: true,
      });
      const restockId = makeUuid('rst_b2b');
      const isPaid = payload.payment_status === 'paid';

      mutations.push({
        idempotency_key: `${batchKey}_rh_${i}`,
        table: 'vendor_restocks',
        op: 'upsert',
        rev: null,
        row: {
          id: restockId,
          branch_id: 'main',
          supplier: order.supplier_name,
          supplier_kra_pin: payload.supplier_kra_pin || order.supplier_kra_pin || null,
          etims_cu_invc_no: payload.etims_cu_invc_no || order.etims_cu_invc_no || null,
          b2b_order_id: order.id,
          po_number: order.po_number,
          expense_mode: 'resale_stock',
          payment_status: payload.payment_status,
          paid: isPaid ? 1 : 0,
          vat_eligible: vatElig ? 1 : 0,
          input_vat_amount_minor: vatElig ? kesToMinor(vatCalc.taxAmt) : 0,
          total_cost_minor: lineTotalMinor,
          restock_date: receivedDate,
          verified_by: payload.verified_by || null,
          verified_at: nowIso,
        },
      });

      mutations.push({
        idempotency_key: `${batchKey}_rl_${i}`,
        table: 'vendor_restock_lines',
        op: 'upsert',
        rev: null,
        row: {
          id: restockId,
          restock_id: restockId,
          branch_id: 'main',
          sku_id: skuId,
          item_name: ordLine.item_name,
          category: ordLine.category,
          qty: actualQty,
          ordered_qty: ordLine.ordered_qty,
          actual_qty_received: actualQty,
          damaged_short_qty: damagedShort,
          unit_cost_minor: unitCostMinor,
          total_cost_minor: lineTotalMinor,
          tax_ty_cd: taxTyCd,
          vat_eligible: vatElig ? 1 : 0,
          input_vat_amount_minor: vatElig ? kesToMinor(vatCalc.taxAmt) : 0,
          batch_no: override?.batch_no || null,
          expiry_date: override?.expiry_date || null,
          wac_before_minor: wacBeforeMinor,
          wac_after_minor: wacAfterMinor,
          short_delivery_flagged: lineShortFlag ? 1 : 0,
          short_delivery_resolved: 0,
          short_delivery_note: override?.short_delivery_note || null,
        },
      });
    }

    mutations.push({
      idempotency_key: `${batchKey}_ord`,
      table: 'b2b_orders',
      op: 'upsert',
      rev: order.rev,
      row: {
        ...order,
        status: anyShort ? 'SHORT_DELIVERY_FLAGGED' : 'RECEIVED',
        payment_status: payload.payment_status,
        vat_eligible:
          payload.vat_eligible !== undefined ? (payload.vat_eligible ? 1 : 0) : order.vat_eligible,
        supplier_kra_pin: payload.supplier_kra_pin || order.supplier_kra_pin || null,
        etims_cu_invc_no: payload.etims_cu_invc_no || order.etims_cu_invc_no || null,
        received_verified_at: nowIso,
        received_verified_by: payload.verified_by || null,
        short_delivery_flagged: anyShort ? 1 : 0,
        supplier_followup_status: anyShort ? 'open' : order.supplier_followup_status,
        total_received_minor: totalReceivedMinor,
      },
    });

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    const updatedOrder = collections.b2b_restock_orders.find((o) => o.id === order.id)!;
    return {
      ok: true,
      order: updatedOrder,
      b2b_restock_orders: collections.b2b_restock_orders,
      skus: collections.skus,
      restocks: collections.restocks,
    };
  },

  resolveB2bShortDeliveryFollowup: async (
    token: string | null,
    payload: ResolveB2bShortDeliveryFollowupPayload
  ): Promise<ResolveB2bShortDeliveryFollowupResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.resolveB2bShortDeliveryFollowup(token, payload);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const order = snap.b2b_orders[b2bOrderKey(payload.order_id, 'OUTGOING')];
    if (!order) {
      throw new ApiHttpError(404, 'B2B order not found.');
    }

    const batchKey = makeUuid('fb2b');
    const mutations: PushMutationInput[] = [
      {
        idempotency_key: `${batchKey}_ord`,
        table: 'b2b_orders',
        op: 'upsert',
        rev: order.rev,
        row: {
          ...order,
          status: 'RECEIVED',
          short_delivery_resolved: 1,
          supplier_followup_status: 'resolved',
          supplier_followup_note: payload.note || 'Resolved with supplier',
        },
      },
    ];

    for (const hdr of Object.values(snap.restocks)) {
      if (!hdr || hdr.deleted_at || hdr.b2b_order_id !== order.id) continue;
      for (const ln of Object.values(snap.restock_lines)) {
        if (!ln || ln.deleted_at || ln.restock_id !== hdr.id || !ln.short_delivery_flagged) {
          continue;
        }
        mutations.push({
          idempotency_key: `${batchKey}_rl_${ln.id}`,
          table: 'vendor_restock_lines',
          op: 'upsert',
          rev: ln.rev,
          row: {
            ...ln,
            short_delivery_resolved: 1,
          },
        });
      }
    }

    const pushed = await pushV2Mutations(token, snap, mutations);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    const updatedOrder = collections.b2b_restock_orders.find((o) => o.id === order.id)!;
    return {
      ok: true,
      order: updatedOrder,
      b2b_restock_orders: collections.b2b_restock_orders,
      restocks: collections.restocks,
    };
  },

  recordVendorSales: async (
    token: string | null,
    items: RecordVendorSalesItems,
    date?: string,
    auditEvents?: Parameters<typeof api.recordVendorSales>[3],
    timeoutMs?: number,
    redeemCode?: string,
    b2bOrderId?: string,
    approvalId?: string,
    extraHeaders?: Record<string, string>,
    loyaltyCustomerId?: string
  ): Promise<RecordVendorSalesResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.recordVendorSales(
        token,
        items,
        date,
        auditEvents,
        timeoutMs,
        redeemCode,
        b2bOrderId,
        approvalId,
        extraHeaders,
        loyaltyCustomerId
      );
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const etimsCfg = getEffectiveConfig(snap);
    const saleDate = date || todayIso();
    const nowIso = new Date().toISOString();
    const batchKey = makeUuid('sale');
    const defaultReceiptId = makeUuid('rcp');
    const receiptGroups = new Map<string, RecordVendorSalesItems>();

    for (const item of items) {
      const rcpId = (item.receipt_id && item.receipt_id.trim()) || defaultReceiptId;
      const bucket = receiptGroups.get(rcpId) || [];
      bucket.push(item);
      receiptGroups.set(rcpId, bucket);
    }

    const mutations: PushMutationInput[] = [];
    const pendingStock = new Map<string, number>();

    let receiptSeq = 0;
    for (const [receiptId, lines] of receiptGroups.entries()) {
      const first = lines[0];
      const paymentMethod: SalePaymentMethod = first.payment_method || 'cash';
      const receiptNo =
        first.receipt_no || `MZ-${Date.now().toString(36).toUpperCase().slice(-5)}`;
      const saleUuid = first.sale_uuid || makeUuid('suuid');

      let cashMinor = 0;
      let mpesaMinor = 0;
      let cardMinor = 0;
      let walletMinor = 0;
      let bankMinor = 0;
      let discountMinor = 0;
      let taxableMinor = 0;
      let taxMinor = 0;
      let totalMinor = 0;
      let profitMinor = 0;

      lines.forEach((ln, lineIdx) => {
        const sku = snap.skus[ln.sku_id];
        const qty = Math.max(0, Number(ln.qty || 0));
        const catalogUnitMinor =
          ln.catalog_unit_price !== undefined
            ? kesToMinor(ln.catalog_unit_price)
            : sku?.sell_price_minor ?? kesToMinor(ln.unit_price ?? 0);
        const unitPriceMinor =
          ln.unit_price !== undefined ? kesToMinor(ln.unit_price) : catalogUnitMinor;
        const lineDiscountMinor = kesToMinor(ln.discount_amount ?? 0);
        const costPriceMinor = sku?.cost_price_minor ?? 0;

        const taxDetails = getEffectiveTaxDetailsForSku(
          sku
            ? {
                category: sku.category,
                tax_ty_cd: (ln.tax_ty_cd || sku.tax_ty_cd || undefined) as KraTaxTypeCode | undefined,
                tax_override: ln.tax_ty_cd ? true : Boolean(sku.tax_override),
              }
            : {
                category: 'General',
                tax_ty_cd: ln.tax_ty_cd || getEtimsVerticalDefaults('General').defaultTaxTyCd,
                tax_override: Boolean(ln.tax_ty_cd),
              },
          etimsCfg,
          saleDate
        );

        const taxCalc = calculateEtimsLineTax({
          qty,
          unitPrice: minorToKes(unitPriceMinor),
          taxTyCd: ln.tax_ty_cd || taxDetails.taxTyCd,
          discountAmount: minorToKes(lineDiscountMinor),
          taxInclusive: etimsCfg.prices_tax_inclusive !== false,
        });

        const lineTotalMinor = kesToMinor(taxCalc.totAmt);
        const lineTaxableMinor = kesToMinor(taxCalc.taxblAmt);
        const lineTaxMinor = kesToMinor(taxCalc.taxAmt);
        const lineCostTotalMinor = Math.round(qty * costPriceMinor);
        const lineProfitMinor = lineTotalMinor - lineTaxMinor - lineCostTotalMinor;

        discountMinor += lineDiscountMinor;
        taxableMinor += lineTaxableMinor;
        taxMinor += lineTaxMinor;
        totalMinor += lineTotalMinor;
        profitMinor += lineProfitMinor;

        if (paymentMethod === 'split') {
          cashMinor += kesToMinor(ln.cash_amount ?? 0);
          mpesaMinor += kesToMinor(ln.mpesa_amount ?? 0);
          cardMinor += kesToMinor(ln.card_amount ?? 0);
          walletMinor += kesToMinor(ln.wallet_amount ?? 0);
          bankMinor += kesToMinor(ln.bank_amount ?? 0);
        } else if (paymentMethod === 'cash') {
          cashMinor += lineTotalMinor;
        } else if (paymentMethod === 'mpesa') {
          mpesaMinor += lineTotalMinor;
        } else if (paymentMethod === 'card') {
          cardMinor += lineTotalMinor;
        } else if (paymentMethod === 'wallet_qr') {
          walletMinor += lineTotalMinor;
        } else if (paymentMethod === 'bank_transfer') {
          bankMinor += lineTotalMinor;
        }

        const lineId = `${receiptId}_${lineIdx + 1}`;
        mutations.push({
          idempotency_key: `${batchKey}_sl_${receiptSeq}_${lineIdx}`,
          table: 'vendor_sale_lines',
          op: 'upsert',
          rev: null,
          row: {
            id: lineId,
            sale_id: receiptId,
            branch_id: 'main',
            sku_id: ln.sku_id,
            sku_name: sku?.name || ln.sku_id,
            image_url: sku?.image_url || null,
            qty,
            unit_price_minor: unitPriceMinor,
            catalog_unit_price_minor: catalogUnitMinor,
            discount_amount_minor: lineDiscountMinor,
            cost_price_minor: costPriceMinor,
            tax_ty_cd: taxCalc.taxTyCd,
            taxable_amount_minor: lineTaxableMinor,
            tax_amount_minor: lineTaxMinor,
            total_minor: lineTotalMinor,
            profit_minor: lineProfitMinor,
          },
        });

        const lvlKey = stockKey(ln.sku_id, 'main', 'default');
        const existingLvl = snap.stock_levels[lvlKey];
        if (existingLvl) {
          const curQty = pendingStock.get(ln.sku_id) ?? existingLvl.qty;
          pendingStock.set(ln.sku_id, Math.max(0, curQty - qty));
        }
      });

      const isCredit = paymentMethod === 'credit';
      const paid = first.paid !== undefined ? (first.paid ? 1 : 0) : isCredit ? 0 : 1;

      mutations.push({
        idempotency_key: `${batchKey}_sh_${receiptSeq}`,
        table: 'vendor_sales',
        op: 'upsert',
        rev: null,
        row: {
          id: receiptId,
          branch_id: 'main',
          receipt_no: receiptNo,
          sale_uuid: saleUuid,
          channel: 'pos',
          sale_date: saleDate,
          created_at: nowIso,
          shift_id: first.shift_id || null,
          rcpt_ty_cd: 'S',
          payment_method: paymentMethod,
          capture_mode: first.capture_mode || 'MANUAL',
          c2b_trans_id: first.c2b_trans_id || null,
          payment_provider: first.payment_provider || null,
          payment_reference: first.payment_reference || null,
          cash_amount_minor: cashMinor,
          mpesa_amount_minor: mpesaMinor,
          card_amount_minor: cardMinor,
          wallet_amount_minor: walletMinor,
          bank_amount_minor: bankMinor,
          discount_amount_minor: discountMinor,
          taxable_amount_minor: taxableMinor,
          tax_amount_minor: taxMinor,
          total_minor: totalMinor,
          profit_minor: profitMinor,
          customer_name: first.customer_name || null,
          customer_phone: first.customer_phone || null,
          customer_kra_pin: first.customer_kra_pin || null,
          paid,
          credit_due_date: first.credit_due_date || null,
          credit_paid_amount_minor: paid ? totalMinor : 0,
          cashier_id: first.cashier_id || null,
          cashier_name: first.cashier_name || null,
          note: first.note || null,
        },
      });

      receiptSeq += 1;
    }

    let stockSeq = 0;
    for (const [skuId, nextQty] of pendingStock.entries()) {
      const existingLvl = snap.stock_levels[stockKey(skuId, 'main', 'default')];
      if (!existingLvl) continue;
      mutations.push({
        idempotency_key: `${batchKey}_st_${stockSeq}`,
        table: 'vendor_stock_levels',
        op: 'upsert',
        rev: existingLvl.rev,
        row: {
          ...existingLvl,
          qty: nextQty,
        },
      });
      stockSeq += 1;
    }

    if (b2bOrderId && b2bOrderId.trim()) {
      const ord = snap.b2b_orders[b2bOrderKey(b2bOrderId.trim(), 'INCOMING')];
      if (ord) {
        mutations.push({
          idempotency_key: `${batchKey}_b2b`,
          table: 'b2b_orders',
          op: 'upsert',
          rev: ord.rev,
          row: {
            ...ord,
            status: 'COMPLETED',
            completed_at: nowIso,
            pos_receipt_id: defaultReceiptId,
          },
        });
      }
    }

    const pushed = await pushV2Mutations(token, snap, mutations, timeoutMs, extraHeaders);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    return {
      skus: collections.skus,
      sales: collections.sales,
      receipt_id: items[0]?.receipt_id || defaultReceiptId,
      state_version: String(pushed.snapshot.sync_rev),
    };
  },

  manageVendorSale: async (
    token: string | null,
    payload: ManageVendorSalePayload,
    extraHeaders?: Record<string, string>
  ): Promise<ManageVendorSaleResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.manageVendorSale(token, payload, extraHeaders);
    }

    const snap = await ensureHydratedV2Snapshot(token);
    const line = snap.sale_lines[payload.id];
    const header = snap.sales[line?.sale_id || payload.id];
    if (!line || !header) {
      throw new ApiHttpError(404, 'Sale line not found in local sync cache.');
    }

    const batchKey = makeUuid('msale');
    const mutations: PushMutationInput[] = [];
    const nowIso = new Date().toISOString();

    if (payload.action === 'delete') {
      const siblingLines = Object.values(snap.sale_lines).filter(
        (l) => l && !l.deleted_at && l.sale_id === header.id
      );
      mutations.push({
        idempotency_key: `${batchKey}_sl`,
        table: 'vendor_sale_lines',
        op: 'delete',
        rev: line.rev,
        row: { id: line.id, sale_id: line.sale_id },
      });

      if (siblingLines.length <= 1) {
        mutations.push({
          idempotency_key: `${batchKey}_sh`,
          table: 'vendor_sales',
          op: 'delete',
          rev: header.rev,
          row: { id: header.id },
        });
      } else {
        mutations.push({
          idempotency_key: `${batchKey}_sh`,
          table: 'vendor_sales',
          op: 'upsert',
          rev: header.rev,
          row: {
            ...header,
            total_minor: Math.max(0, header.total_minor - line.total_minor),
            taxable_amount_minor: Math.max(0, header.taxable_amount_minor - line.taxable_amount_minor),
            tax_amount_minor: Math.max(0, header.tax_amount_minor - line.tax_amount_minor),
            profit_minor: header.profit_minor - line.profit_minor,
          },
        });
      }

      if (line.sku_id) {
        const lvl = snap.stock_levels[stockKey(line.sku_id, 'main', 'default')];
        if (lvl) {
          mutations.push({
            idempotency_key: `${batchKey}_st`,
            table: 'vendor_stock_levels',
            op: 'upsert',
            rev: lvl.rev,
            row: {
              ...lvl,
              qty: Math.max(0, lvl.qty + Number(line.qty || 0)),
            },
          });
        }
      }
    } else if (payload.action === 'confirm_bank_clearance') {
      mutations.push({
        idempotency_key: `${batchKey}_sh`,
        table: 'vendor_sales',
        op: 'upsert',
        rev: header.rev,
        row: {
          ...header,
          settlement_status: 'verified',
        },
      });
    } else if (payload.action === 'record_credit_payment') {
      const repayMinor = kesToMinor(payload.amount || 0);
      const nextPaidMinor = Math.min(header.total_minor, header.credit_paid_amount_minor + repayMinor);
      const fullyPaid = nextPaidMinor >= header.total_minor ? 1 : 0;
      const existingPayments = safeJsonParse<CreditRepaymentRecord[]>(
        header.credit_payments_json,
        []
      );
      const nextPayments: CreditRepaymentRecord[] = [
        ...existingPayments,
        {
          id: makeUuid('repay'),
          amount: minorToKes(repayMinor),
          method: payload.method || 'cash',
          ...(payload.reference ? { reference: payload.reference } : {}),
          date: todayIso(),
          ...(payload.note ? { note: payload.note } : {}),
        },
      ];

      mutations.push({
        idempotency_key: `${batchKey}_sh`,
        table: 'vendor_sales',
        op: 'upsert',
        rev: header.rev,
        row: {
          ...header,
          credit_paid_amount_minor: nextPaidMinor,
          paid: fullyPaid,
          credit_settled_at: fullyPaid ? nowIso : header.credit_settled_at,
          credit_payments_json: JSON.stringify(nextPayments),
        },
      });
    } else {
      const nextQty = payload.qty !== undefined ? Math.max(0, Number(payload.qty)) : line.qty;
      const nextUnitPriceMinor =
        payload.unit_price !== undefined ? kesToMinor(payload.unit_price) : line.unit_price_minor;
      const nextTotalMinor = Math.round(nextQty * nextUnitPriceMinor);
      const nextProfitMinor = nextTotalMinor - line.tax_amount_minor - Math.round(nextQty * line.cost_price_minor);
      const totalDeltaMinor = nextTotalMinor - line.total_minor;
      const profitDeltaMinor = nextProfitMinor - line.profit_minor;

      mutations.push({
        idempotency_key: `${batchKey}_sl`,
        table: 'vendor_sale_lines',
        op: 'upsert',
        rev: line.rev,
        row: {
          ...line,
          qty: nextQty,
          unit_price_minor: nextUnitPriceMinor,
          total_minor: nextTotalMinor,
          profit_minor: nextProfitMinor,
        },
      });
      mutations.push({
        idempotency_key: `${batchKey}_sh`,
        table: 'vendor_sales',
        op: 'upsert',
        rev: header.rev,
        row: {
          ...header,
          sale_date: payload.date ?? header.sale_date,
          note: payload.note !== undefined ? payload.note : header.note,
          payment_method: payload.payment_method || header.payment_method,
          cash_amount_minor:
            payload.cash_amount !== undefined
              ? kesToMinor(payload.cash_amount)
              : header.cash_amount_minor,
          mpesa_amount_minor:
            payload.mpesa_amount !== undefined
              ? kesToMinor(payload.mpesa_amount)
              : header.mpesa_amount_minor,
          card_amount_minor:
            payload.card_amount !== undefined
              ? kesToMinor(payload.card_amount)
              : header.card_amount_minor,
          wallet_amount_minor:
            payload.wallet_amount !== undefined
              ? kesToMinor(payload.wallet_amount)
              : header.wallet_amount_minor,
          bank_amount_minor:
            payload.bank_amount !== undefined
              ? kesToMinor(payload.bank_amount)
              : header.bank_amount_minor,
          payment_provider:
            payload.payment_provider !== undefined
              ? payload.payment_provider
              : header.payment_provider,
          payment_reference:
            payload.payment_reference !== undefined
              ? payload.payment_reference
              : header.payment_reference,
          bank_rail: payload.bank_rail !== undefined ? payload.bank_rail : header.bank_rail,
          settlement_status:
            payload.settlement_status !== undefined
              ? payload.settlement_status
              : header.settlement_status,
          customer_name:
            payload.customer_name !== undefined ? payload.customer_name : header.customer_name,
          customer_phone:
            payload.customer_phone !== undefined ? payload.customer_phone : header.customer_phone,
          customer_kra_pin:
            payload.customer_kra_pin !== undefined
              ? payload.customer_kra_pin
              : header.customer_kra_pin,
          credit_due_date:
            payload.credit_due_date !== undefined ? payload.credit_due_date : header.credit_due_date,
          paid: payload.paid !== undefined ? (payload.paid ? 1 : 0) : header.paid,
          total_minor: Math.max(0, header.total_minor + totalDeltaMinor),
          profit_minor: header.profit_minor + profitDeltaMinor,
        },
      });

      const qtyDelta = nextQty - line.qty;
      if (line.sku_id && qtyDelta !== 0) {
        const lvl = snap.stock_levels[stockKey(line.sku_id, 'main', 'default')];
        if (lvl) {
          mutations.push({
            idempotency_key: `${batchKey}_st`,
            table: 'vendor_stock_levels',
            op: 'upsert',
            rev: lvl.rev,
            row: {
              ...lvl,
              qty: Math.max(0, lvl.qty - qtyDelta),
            },
          });
        }
      }
    }

    const pushed = await pushV2Mutations(token, snap, mutations, undefined, extraHeaders);
    const collections = materializeSnapshotCollections(pushed.snapshot);
    return {
      skus: collections.skus,
      sales: collections.sales,
      state_version: String(pushed.snapshot.sync_rev),
    };
  },

  submitCompactSalesBatch: async (
    token: string | null,
    payload: { payload_gz_b64?: string } | CompactBatchPayload
  ): Promise<SubmitCompactSalesBatchResponse> => {
    if (!isV2BusinessSyncEnabled()) {
      return api.submitCompactSalesBatch(token, payload);
    }

    const compact: CompactBatchPayload =
      'payload_gz_b64' in payload && payload.payload_gz_b64
        ? await gzipDecompressJsonBase64<CompactBatchPayload>(payload.payload_gz_b64)
        : (payload as CompactBatchPayload);

    const decodeMethod = (m?: string): SalePaymentMethod => {
      if (m === 'm') return 'mpesa';
      if (m === 'k') return 'card';
      if (m === 'b') return 'bank_transfer';
      if (m === 'r') return 'credit';
      if (m === 'w') return 'wallet_qr';
      if (m === 's') return 'split';
      return 'cash';
    };

    const expandedItems: RecordVendorSalesItems = (compact.lines || [])
      .filter((ln) => Boolean(ln && ln.s))
      .map((ln) => ({
        sku_id: String(ln.s || ''),
        qty: Math.max(0, Number(ln.q ?? 1)),
        unit_price: ln.p !== undefined ? Number(ln.p) : undefined,
        payment_method: decodeMethod(ln.m),
        receipt_no: ln.r || undefined,
        receipt_id: ln.r ? `rcp_${compact.batch_id}_${ln.r}` : `rcp_${compact.batch_id}`,
        sale_uuid: `${compact.batch_id}_${ln.s}_${ln.r || '0'}`,
        capture_mode: 'OFFLINE_MANUAL',
      }));

    const res = await businessStore.recordVendorSales(
      token,
      expandedItems,
      compact.business_date
    );
    return {
      ok: true,
      batch_id: compact.batch_id,
      idempotent_replay: false,
      applied_lines: expandedItems.length,
      skus: res.skus,
      sales: res.sales,
    };
  },
};
