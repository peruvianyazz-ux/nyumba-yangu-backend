/** Moves one business between the single record and the row store, in one transaction each way. */
import { assignProductCodes, productCodePrefix } from '../../../src/shared/productCodes.ts';
import type { VendorSale, VendorSku } from '../../../src/shared/types.ts';
import { commitSale } from './salesStore.ts';
import type { Env } from '../../index.ts';

/** D1 refuses a value over 2,000,000 bytes, so a record larger than this cannot be rebuilt. */
export const MAX_RECORD_CHARS = 1_900_000;

interface MovableState {
  rows_store?: boolean;
  product_count?: number;
  code_seq?: number;
  row_seq?: number;
  row_epoch?: string;
  skus: VendorSku[];
  sales: VendorSale[];
}

interface Move<S> {
  db: Env['DB'];
  businessId: string;
  state: S;
  version: string;
  nextVersion: string;
  encode: (state: S) => string;
}

/** Rows are keyed by id, so a repeated id in old data gets a suffix instead of failing the move. */
function uniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id;
    for (let n = 2; seen.has(id); n += 1) id = `${item.id}_${n}`;
    seen.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

export async function moveToRows<S extends MovableState>(
  move: Move<S>,
  businessType: unknown
): Promise<'saved' | 'stale'> {
  const { state } = move;
  const skus = uniqueIds(state.skus.map((sku) => ({ ...sku })));
  // Every row needs its own code before the unique index sees it.
  assignProductCodes(skus, businessType);
  const pattern = new RegExp(`^${productCodePrefix(businessType)}-(\\d+)$`, 'i');
  const highest = skus.reduce((max, sku) => Math.max(max, Number(pattern.exec(sku.sku_code || '')?.[1] || 0)), 0);
  // A new epoch tells every device to drop any copy it kept from an earlier move.
  const row_epoch = crypto.randomUUID();
  const kept: S = {
    ...state,
    rows_store: true,
    product_count: skus.length,
    code_seq: highest,
    row_seq: 1,
    row_epoch,
    skus: [],
    sales: [],
  };
  return commitSale(move.db, move.businessId, {
    replace: true,
    seq: 1,
    stock: [],
    newProducts: skus,
    sales: uniqueIds(state.sales),
    record: { payload: move.encode(kept), expected: move.version, next: move.nextVersion },
  });
}

export async function moveToRecord<S extends MovableState>(move: Move<S>): Promise<'saved' | 'stale' | 'too_big'> {
  const [products, sales] = await Promise.all([
    move.db
      .prepare('SELECT id, sku_code, stock, doc FROM biz_products WHERE business_id = ?')
      .bind(move.businessId)
      .all<{ id: string; sku_code: string; stock: number; doc: string }>(),
    move.db
      .prepare('SELECT doc FROM biz_sales WHERE business_id = ?')
      .bind(move.businessId)
      .all<{ doc: string }>(),
  ]);
  const restored: S = {
    ...move.state,
    rows_store: undefined,
    product_count: undefined,
    code_seq: undefined,
    row_seq: undefined,
    row_epoch: undefined,
    skus: (products.results || []).map((row) => ({
      ...(JSON.parse(row.doc) as VendorSku),
      id: row.id,
      sku_code: row.sku_code,
      units_remaining: row.stock,
    })),
    // The record lists sales newest first.
    sales: (sales.results || [])
      .map((row) => JSON.parse(row.doc) as VendorSale)
      .sort((a, b) => (b.created_at || b.date || '').localeCompare(a.created_at || a.date || '')),
  };
  const payload = move.encode(restored);
  if (payload.length > MAX_RECORD_CHARS) return 'too_big';
  return commitSale(move.db, move.businessId, {
    replace: true,
    stock: [],
    sales: [],
    record: { payload, expected: move.version, next: move.nextVersion },
  });
}
