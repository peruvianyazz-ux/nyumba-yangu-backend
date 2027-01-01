/**
 * Main-location stock of a row-store business lives on biz_products. Warehouse moves change it with
 * statements that join the move's own batch, so the ledger and the stock commit or fail together.
 * Other locations stay on vendor_stock_levels.
 */
import { deflate, inflate } from 'pako';
import type { Env } from '../../index.ts';
import { GuardError } from '../_shared/guards.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

export interface MainStockMove {
  statements: D1Statement[];
  /** Brings marketplace listings in line. Call after the batch commits. */
  after: () => Promise<void>;
}

const CONFLICT = 'main_stock_moved';

export const isMainStockConflict = (err: unknown) => /malformed JSON/i.test(err instanceof Error ? err.message : String(err));

export const mainStockConflict = () =>
  new GuardError(409, 'STOCK_CHANGED', 'Stock changed while saving. Refresh stock and try again.');

function decode(raw: string): Record<string, unknown> {
  if (!raw.startsWith('Z:')) return JSON.parse(raw);
  return JSON.parse(new TextDecoder().decode(inflate(Uint8Array.from(atob(raw.slice(2)), (c) => c.charCodeAt(0)))));
}

function encode(doc: unknown): string {
  const bytes = deflate(new TextEncoder().encode(JSON.stringify(doc)), { level: 6 });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `Z:${btoa(binary)}`;
}

export async function prepareMainStockMove(
  db: Env['DB'],
  businessId: string,
  deltas: ReadonlyArray<{ sku_id: string; qty_delta: number }>,
  nowIso: string
): Promise<MainStockMove> {
  const totals = new Map<string, number>();
  for (const d of deltas) totals.set(d.sku_id, (totals.get(d.sku_id) || 0) + d.qty_delta);
  const changes = JSON.stringify([...totals].filter(([, qty]) => qty !== 0));
  if (changes === '[]') return { statements: [], after: async () => {} };
  const row = await db
    .prepare('SELECT payload, updated FROM vendor_states WHERE uid = ?')
    .bind(businessId)
    .first<{ payload: string; updated: string }>();
  if (!row) throw mainStockConflict();
  const doc = decode(row.payload);
  // Devices read rows newer than the last change number they saw.
  const seq = Number(doc.row_seq || 0) + 1;
  const statements = [
    // json() of a non-JSON word raises, which rolls the whole batch back: the record moved, or stock would go negative.
    db
      .prepare(
        `SELECT CASE WHEN
           EXISTS (SELECT 1 FROM vendor_states WHERE uid = ?1 AND updated = ?2)
           AND (SELECT COUNT(*) FROM json_each(?3) AS e CROSS JOIN biz_products AS p
                  ON p.business_id = ?1 AND p.id = json_extract(e.value, '$[0]')
                 AND p.stock + json_extract(e.value, '$[1]') >= -0.000001) = json_array_length(?3)
         THEN 1 ELSE json('${CONFLICT}') END`
      )
      .bind(businessId, row.updated, changes),
    db
      .prepare(
        `UPDATE biz_products SET stock = round(biz_products.stock + json_extract(e.value, '$[1]'), 3),
           rev = biz_products.rev + 1, changed = ?
         FROM json_each(?) AS e
         WHERE biz_products.business_id = ? AND biz_products.id = json_extract(e.value, '$[0]')
           AND biz_products.id IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`
      )
      .bind(seq, changes, businessId, changes),
    db
      .prepare('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')
      .bind(encode({ ...doc, row_seq: seq }), `${nowIso}_${crypto.randomUUID().slice(0, 6)}`, businessId, row.updated),
  ];
  const after = async () => {
    await db
      .prepare(
        `UPDATE vendor_listings SET units_remaining = p.stock, updated = ?
         FROM biz_products AS p
         WHERE p.business_id = ? AND p.id IN (SELECT json_extract(value, '$[0]') FROM json_each(?))
           AND vendor_listings.id = p.business_id || ':' || p.id AND vendor_listings.vendor_uid = p.business_id`
      )
      .bind(nowIso, businessId, changes)
      .run()
      .catch(() => undefined);
    await db
      .prepare(
        `INSERT INTO kv_store (k, v) VALUES ('vendor:rev', '1')
         ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`
      )
      .run()
      .catch(() => undefined);
  };
  return { statements, after };
}
