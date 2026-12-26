/**
 * Stock for businesses that still keep their records in the vendor_states document
 * (state_mode 'json' or 'dual'). The document holds one stock figure per product,
 * so it stands for the main branch and default warehouse only.
 */
import { deflate, inflate } from 'pako';
import type { Env } from '../../index.ts';
import { GuardError } from '../_shared/guards.ts';

export interface BlobSku {
  id: string;
  name?: string;
  barcode?: string | null;
  category?: string | null;
  cost_price?: number;
  units_remaining?: number;
  updated?: string;
}

interface BlobDoc {
  skus?: BlobSku[];
  stocktake_applied?: string[];
}

interface BlobRow {
  payload: string;
  updated: string;
  state_mode: string | null;
}

function decode(raw: string): BlobDoc {
  if (!raw.startsWith('Z:')) return JSON.parse(raw) as BlobDoc;
  const bytes = Uint8Array.from(atob(raw.slice(2)), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(inflate(bytes))) as BlobDoc;
}

function encode(doc: BlobDoc): string {
  const bytes = deflate(new TextEncoder().encode(JSON.stringify(doc)), { level: 6 });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `Z:${btoa(binary)}`;
}

async function readRow(db: Env['DB'], businessId: string): Promise<BlobRow | null> {
  return db
    .prepare('SELECT payload, updated, state_mode FROM vendor_states WHERE uid = ?')
    .bind(businessId)
    .first<BlobRow>();
}

/** Products from the document, or null when this count should use the normalized tables. */
export async function loadBlobSkus(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  warehouseId: string
): Promise<BlobSku[] | null> {
  if (branchId !== 'main' || warehouseId !== 'default') return null;
  const row = await readRow(db, businessId);
  if (!row || row.state_mode === 'tables') return null;
  return (decode(row.payload).skus || []).filter((sku) => sku && sku.id);
}

/**
 * Add each counted difference to current stock, once per stocktake. Using the
 * difference keeps sales made between counting and posting.
 */
export async function applyStocktakeToBlob(
  db: Env['DB'],
  businessId: string,
  sessionId: string,
  deltas: ReadonlyArray<{ sku_id: string; qty_delta: number }>,
  nowIso: string
): Promise<void> {
  const bySku = new Map(deltas.map((d) => [d.sku_id, d.qty_delta]));
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await readRow(db, businessId);
    if (!row) return;
    const doc = decode(row.payload);
    if (doc.stocktake_applied?.includes(sessionId)) return;
    const changed: BlobSku[] = [];
    for (const sku of doc.skus || []) {
      const delta = bySku.get(sku.id);
      if (delta === undefined) continue;
      const next = Number(sku.units_remaining || 0) + delta;
      sku.units_remaining = Math.max(0, Math.round(next * 1000) / 1000);
      sku.updated = nowIso;
      changed.push(sku);
    }
    doc.stocktake_applied = [sessionId, ...(doc.stocktake_applied || [])].slice(0, 50);
    const res = (await db
      .prepare('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')
      .bind(encode(doc), `${nowIso}_${sessionId.slice(-6)}`, businessId, row.updated)
      .run()) as { meta?: { changes?: number } };
    if (res?.meta?.changes === 0) continue;
    // Marketplace stock follows. A shop with no listings has nothing to update.
    for (const sku of changed) {
      await db
        .prepare('UPDATE vendor_listings SET units_remaining = ?, updated = ? WHERE id = ? AND vendor_uid = ?')
        .bind(sku.units_remaining, nowIso, `${businessId}:${sku.id}`, businessId)
        .run()
        .catch(() => undefined);
    }
    await db
      .prepare(
        `INSERT INTO kv_store (k, v) VALUES ('vendor:rev', '1')
         ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`
      )
      .run()
      .catch(() => undefined);
    return;
  }
  throw new GuardError(409, 'STORE_BUSY', 'The store is saving another change. Please post again.');
}
