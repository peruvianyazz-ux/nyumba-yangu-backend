/**
 * A device's copy of a row-store business's products and sales. The first read brings everything;
 * later ones bring only what changed, so screens, reports and offline selling keep a full list
 * without reading it again.
 */
import type { VendorSale, VendorSku } from '../shared/types.ts';

export interface RowsMarker {
  business: string;
  epoch: string;
  seq: number;
}

type Cursor = [number, string];
type DeletedCursor = [number, string, string];

export interface RowPosition {
  p: Cursor;
  s: Cursor | null;
  d: DeletedCursor;
}

export interface RowPage {
  products: Array<{ changed: number; row: VendorSku }>;
  sales: Array<{ changed: number; row: VendorSale }>;
  deleted: Array<{ kind: 'p' | 's'; id: string; changed: number }>;
  next: RowPosition;
  more: boolean;
}

type Kind = 'p' | 's';
interface Stored<T> {
  changed: number;
  row: T;
}

interface Meta extends RowPosition {
  epoch: string;
  seq: number;
  /** False until the first read has finished. */
  complete: boolean;
}

interface Copy {
  meta: Meta;
  products: Map<string, Stored<VendorSku>>;
  sales: Map<string, Stored<VendorSale>>;
}

/** As many sale lines as a single business record holds. */
export const KEPT_SALES = 2000;

const DB_NAME = 'maze_rows_v1';
const copies = new Map<string, Copy>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('rows');
        req.result.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

const rowKey = (business: string, kind: Kind, id: string) => `${business}|${kind}|${id}`;
const rowRange = (business: string) => IDBKeyRange.bound(`${business}|`, `${business}|\uffff`);

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve();
    // A full disk only costs a re-read next time; the copy in memory is still right.
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

const emptyMeta = (marker: RowsMarker): Meta => ({
  epoch: marker.epoch,
  seq: 0,
  complete: false,
  p: [-1, ''],
  s: null,
  // Anything removed before this read is already missing from the tables.
  d: [marker.seq, '', ''],
});

async function loadCopy(business: string): Promise<Copy | null> {
  const held = copies.get(business);
  if (held) return held;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(['rows', 'meta'], 'readonly');
      const metaReq = tx.objectStore('meta').get(business);
      const keysReq = tx.objectStore('rows').getAllKeys(rowRange(business));
      const rowsReq = tx.objectStore('rows').getAll(rowRange(business));
      tx.oncomplete = () => {
        if (!metaReq.result) return resolve(null);
        const copy: Copy = { meta: metaReq.result as Meta, products: new Map(), sales: new Map() };
        (keysReq.result as string[]).forEach((key, index) => {
          const rest = key.slice(business.length + 1);
          const target = rest.startsWith('p|') ? copy.products : copy.sales;
          target.set(rest.slice(2), rowsReq.result[index]);
        });
        copies.set(business, copy);
        resolve(copy);
      };
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Applies one page to memory and to disk in one transaction, so a stopped read resumes cleanly. */
async function applyPage(business: string, copy: Copy, page: RowPage): Promise<void> {
  const puts: Array<[string, unknown]> = [];
  const removes: string[] = [];
  for (const item of page.products) {
    copy.products.set(item.row.id, item);
    puts.push([rowKey(business, 'p', item.row.id), item]);
  }
  for (const item of page.sales) {
    copy.sales.set(item.row.id, item);
    puts.push([rowKey(business, 's', item.row.id), item]);
  }
  for (const gone of page.deleted) {
    const map = gone.kind === 'p' ? copy.products : copy.sales;
    const held = map.get(gone.id);
    // A row added again after it was removed is newer than the removal.
    if (!held || held.changed > gone.changed) continue;
    map.delete(gone.id);
    removes.push(rowKey(business, gone.kind, gone.id));
  }
  if (copy.sales.size > KEPT_SALES) {
    const oldest = [...copy.sales.values()].sort((a, b) => newestFirst(a.row, b.row)).slice(KEPT_SALES);
    for (const item of oldest) {
      copy.sales.delete(item.row.id);
      removes.push(rowKey(business, 's', item.row.id));
    }
  }
  copy.meta = { ...copy.meta, ...page.next };
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(['rows', 'meta'], 'readwrite');
    const rows = tx.objectStore('rows');
    for (const [key, value] of puts) rows.put(value, key);
    for (const key of removes) rows.delete(key);
    tx.objectStore('meta').put(copy.meta, business);
    await done(tx);
  } catch {
    /* the copy in memory is still right */
  }
}

async function resetCopy(marker: RowsMarker): Promise<Copy> {
  const copy: Copy = { meta: emptyMeta(marker), products: new Map(), sales: new Map() };
  copies.set(marker.business, copy);
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction(['rows', 'meta'], 'readwrite');
      tx.objectStore('rows').delete(rowRange(marker.business));
      tx.objectStore('meta').delete(marker.business);
      await done(tx);
    } catch {
      /* nothing kept */
    }
  }
  return copy;
}

const saleTime = (sale: VendorSale) => sale.created_at || sale.date || '';
const newestFirst = (a: VendorSale, b: VendorSale) => saleTime(b).localeCompare(saleTime(a));

function lists(copy: Copy): { skus: VendorSku[]; sales: VendorSale[] } {
  return {
    skus: [...copy.products.values()].map((item) => item.row).sort((a, b) => a.name.localeCompare(b.name)),
    sales: [...copy.sales.values()].map((item) => item.row).sort(newestFirst),
  };
}

async function run(marker: RowsMarker, fetchPage: (position: RowPosition) => Promise<RowPage>) {
  let copy = await loadCopy(marker.business);
  if (!copy || copy.meta.epoch !== marker.epoch) copy = await resetCopy(marker);
  if (copy.meta.complete && copy.meta.seq >= marker.seq) return lists(copy);
  try {
    for (;;) {
      const { p, s, d } = copy.meta;
      const page = await fetchPage({ p, s, d });
      // The first page carries the latest sales; after it, only newer ones are asked for.
      if (!page.next.s) page.next.s = [marker.seq, ''];
      await applyPage(marker.business, copy, page);
      if (!page.more) break;
    }
  } catch (err) {
    // Offline with a finished copy: sell from it. A half-read list would hide products.
    if (copy.meta.complete) return lists(copy);
    throw err;
  }
  copy.meta = { ...copy.meta, seq: marker.seq, complete: true };
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put(copy.meta, marker.business);
      await done(tx);
    } catch {
      /* read again next time */
    }
  }
  return lists(copy);
}

let queue: Promise<unknown> = Promise.resolve();

/** One read at a time, so two screens refreshing together do not fetch the same pages. */
export function syncRows(
  marker: RowsMarker,
  fetchPage: (position: RowPosition) => Promise<RowPage>
): Promise<{ skus: VendorSku[]; sales: VendorSale[] }> {
  const next = queue.then(() => run(marker, fetchPage));
  queue = next.catch(() => undefined);
  return next;
}

/** Drops every copy, on sign-out. */
export async function clearRowCopies(): Promise<void> {
  copies.clear();
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(['rows', 'meta'], 'readwrite');
    tx.objectStore('rows').clear();
    tx.objectStore('meta').clear();
    await done(tx);
  } catch {
    /* nothing to clear */
  }
}
