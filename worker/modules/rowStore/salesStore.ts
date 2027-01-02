/**
 * Row storage for the sales path. A sale costs a fixed number of statements whatever its size:
 * one batch to read, one batch to write. Never query inside a loop here.
 */
import type { Env } from '../../index.ts';
import type { VendorSale, VendorSku } from '../../../src/shared/types.ts';

type Db = Env['DB'];

export interface StoredProduct {
  product: VendorSku;
  /** Changes on every write; a commit is refused if it moved since the read. */
  rev: number;
}

export interface SaleContext {
  products: Map<string, StoredProduct>;
  /** Sale lines already recorded under this sale id, receipt or payment reference. */
  matches: VendorSale[];
}

export interface SaleLookup {
  productIds: string[];
  saleUuid?: string;
  receiptId?: string;
  /** Payment codes to check for reuse; matched against both the reference and the M-Pesa code. */
  paymentRefs?: string[];
  /** Whole receipts. */
  receiptIds?: string[];
  /** Single lines, together with the rest of each line's receipt. */
  saleIds?: string[];
  /** Every line rung up in this register shift. */
  shiftId?: string;
  /** Lines with credit repaid on or after this date. */
  repaidSince?: string;
  /** Products with one of these names, ignoring case. */
  productNames?: string[];
  /** Products already holding one of these codes, ignoring case. */
  productCodes?: string[];
  /** Barcodes, and codes products had before renumbering, ignoring case. */
  barcodes?: string[];
  previousCodes?: string[];
  /** Earlier credit notes against these receipts, or against the receipts of these lines. */
  creditNotesOf?: string[];
  /** Also read the products on the lines found. */
  productsOfSales?: boolean;
}

interface ProductRow {
  id: string;
  sku_code: string;
  stock: number;
  rev: number;
  doc: string;
}

const SALE_INDEXES: Record<string, string> = {
  sale_uuid: 'idx_biz_sales_uuid',
  receipt_id: 'idx_biz_sales_receipt',
  payment_ref: 'idx_biz_sales_payment',
  c2b_ref: 'idx_biz_sales_c2b',
  credit_of: 'idx_biz_sales_credit_of',
  shift_id: 'idx_biz_sales_shift',
  repaid_on: 'idx_biz_sales_repaid',
};

export async function readSaleContext(db: Db, businessId: string, lookup: SaleLookup): Promise<SaleContext> {
  const list = (values: string[] | undefined) => JSON.stringify([...new Set(values || [])]);
  // One branch per thing asked for, so each uses its own index and absent ones read nothing.
  // The index is named because, left to itself, SQLite walks the primary key instead of these partial
  // indexes whenever it also needs doc, which reads every sale the business has ever made.
  const branches: Array<{ from: string; where: string; args: string[] }> = [];
  const by = (where: string, ...args: string[]) => {
    const column = where.slice(0, where.indexOf(' '));
    const index = SALE_INDEXES[column];
    branches.push({ from: index ? `biz_sales INDEXED BY ${index}` : 'biz_sales', where, args: [businessId, ...args] });
  };
  if (lookup.saleUuid) by('sale_uuid = ?', lookup.saleUuid);
  if (lookup.receiptId) by('receipt_id = ?', lookup.receiptId);
  for (const ref of [...new Set(lookup.paymentRefs || [])].slice(0, 4)) {
    by('payment_ref = ?', ref);
    by('c2b_ref = ?', ref);
  }
  if (lookup.receiptIds?.length) by('receipt_id IN (SELECT value FROM json_each(?))', list(lookup.receiptIds));
  if (lookup.saleIds?.length) {
    by('id IN (SELECT value FROM json_each(?))', list(lookup.saleIds));
    by(
      'receipt_id IN (SELECT receipt_id FROM biz_sales WHERE business_id = ? AND id IN (SELECT value FROM json_each(?)))',
      businessId,
      list(lookup.saleIds)
    );
  }
  if (lookup.creditNotesOf?.length) {
    by(
      'credit_of IN (SELECT value FROM json_each(?) UNION SELECT receipt_id FROM biz_sales WHERE business_id = ? AND id IN (SELECT value FROM json_each(?)))',
      list(lookup.creditNotesOf),
      businessId,
      list(lookup.creditNotesOf)
    );
  }
  if (lookup.shiftId) by('shift_id = ?', lookup.shiftId);
  if (lookup.repaidSince) by('repaid_on >= ?', lookup.repaidSince);

  const saleSql = branches.map((branch) => `SELECT id, doc FROM ${branch.from} WHERE business_id = ? AND ${branch.where}`).join(' UNION ');
  const saleArgs = branches.flatMap((branch) => branch.args);
  const fromSales = Boolean(lookup.productsOfSales) && branches.length > 0;
  const statements = [];
  const sources: Array<{ sql: string; args: string[] }> = [];
  if (lookup.productIds.length) sources.push({ sql: 'SELECT value FROM json_each(?)', args: [list(lookup.productIds)] });
  if (lookup.productNames?.length) {
    sources.push({
      sql: 'SELECT id FROM biz_products WHERE business_id = ? AND name_key IN (SELECT value FROM json_each(?))',
      args: [businessId, list(lookup.productNames.map(productNameKey))],
    });
  }
  if (lookup.productCodes?.length) {
    sources.push({
      sql: 'SELECT id FROM biz_products INDEXED BY idx_biz_products_code WHERE business_id = ? AND sku_code COLLATE NOCASE IN (SELECT value FROM json_each(?))',
      args: [businessId, list(lookup.productCodes)],
    });
  }
  for (const [column, values] of [
    ['barcode_key', lookup.barcodes],
    ['prev_code_key', lookup.previousCodes],
  ] as const) {
    if (!values?.length) continue;
    sources.push({
      sql: `SELECT id FROM biz_products WHERE business_id = ? AND ${column} IN (SELECT value FROM json_each(?))`,
      args: [businessId, list(values.map(productNameKey))],
    });
  }
  if (fromSales) sources.push({ sql: `SELECT json_extract(doc, '$.sku_id') FROM (${saleSql})`, args: saleArgs });
  const wantsProducts = sources.length > 0;
  if (wantsProducts) {
    // Ids alone (every import) join straight to the primary key: 2 rows read per product instead of 3.
    statements.push(
      sources.length === 1 && lookup.productIds.length
        ? db
            .prepare(
              'SELECT p.id, p.sku_code, p.stock, p.rev, p.doc FROM json_each(?) AS e CROSS JOIN biz_products AS p ON p.id = e.value WHERE p.business_id = ?'
            )
            .bind(sources[0].args[0], businessId)
        : db
            .prepare(
              `SELECT id, sku_code, stock, rev, doc FROM biz_products WHERE business_id = ? AND id IN (${sources.map((source) => source.sql).join(' UNION ')})`
            )
            .bind(businessId, ...sources.flatMap((source) => source.args))
    );
  }
  if (branches.length > 0) statements.push(db.prepare(saleSql).bind(...saleArgs));
  // A request that touches no products or sales costs nothing here.
  const results = statements.length > 0 ? await runBatch(db, statements) : [];
  const productResult = wantsProducts ? results[0] : undefined;
  const saleResult = branches.length > 0 ? results[wantsProducts ? 1 : 0] : undefined;
  const products = new Map<string, StoredProduct>();
  for (const row of (productResult?.results || []) as unknown as ProductRow[]) {
    const product = { ...(JSON.parse(row.doc) as VendorSku), id: row.id, sku_code: row.sku_code, units_remaining: row.stock };
    products.set(row.id, { product, rev: row.rev });
  }
  const matches = ((saleResult?.results || []) as unknown as Array<{ doc: string }>).map((row) => JSON.parse(row.doc) as VendorSale);
  return { products, matches };
}

export const productNameKey = (name: unknown) => String(name || '').trim().toLowerCase();

export interface SaleCommit {
  /** Clears this business's rows first; only for moving a whole business in or out. */
  replace?: boolean;
  /** Products sold, with the revision that was read and the stock left after the sale. */
  stock: Array<{ id: string; rev: number; stock: number }>;
  newProducts?: VendorSku[];
  /** Products whose details changed, not just their stock. */
  updatedProducts?: Array<{ rev: number; product: VendorSku }>;
  removedProducts?: Array<{ id: string; rev: number }>;
  /** New sale lines. */
  sales: VendorSale[];
  /** Lines already stored whose contents changed, such as a tax receipt arriving. */
  updatedSales?: VendorSale[];
  /** Lines voided. */
  removedSaleIds?: string[];
  saleUuid?: string;
  receiptId?: string;
  /** Saved in the same transaction as the sale, and refused if it moved since the read. */
  record?: { payload: string; expected: string; next: string };
  stamp?: string;
  /** The business's change number for this save, so devices can ask for what is newer. */
  seq?: number;
}

const STALE = 'biz_sale_stale';

/** Splits rows into JSON values that each stay well under D1's per-value size limit. */
function jsonChunks(rows: unknown[], limit = 500_000): string[] {
  const chunks: string[] = [];
  let parts: string[] = [];
  let size = 0;
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (parts.length > 0 && size + text.length > limit) {
      chunks.push(`[${parts.join(',')}]`);
      parts = [];
      size = 0;
    }
    parts.push(text);
    size += text.length + 1;
  }
  if (parts.length > 0) chunks.push(`[${parts.join(',')}]`);
  return chunks;
}

/** Both halves need D1's batch: it is one round trip and one transaction. */
function runBatch(db: Db, statements: Parameters<NonNullable<Db['batch']>>[0]) {
  if (!db.batch) throw new Error('The sales row store needs a database with batch support.');
  return db.batch(statements);
}

const upper = (value: unknown) => String(value || '').trim().toUpperCase() || null;

/** The searchable values of a sale line, taken from the line itself, then the line. */
function saleRow(sale: VendorSale) {
  const repaid = (sale.credit_payments || []).map((payment) => payment.date).sort();
  return [
    sale.id,
    sale.receipt_id ?? null,
    sale.sale_uuid ?? null,
    upper(sale.payment_reference),
    upper(sale.c2b_trans_id),
    sale.shift_id ?? null,
    repaid[repaid.length - 1] ?? null,
    sale,
    sale.credit_note_of_receipt_id ?? null,
  ];
}

/**
 * Writes the sale in one transaction: only the sold products and the new sale lines.
 * Returns 'stale' and writes nothing if a product or the business record changed, or the same sale landed first.
 */
export async function commitSale(db: Db, businessId: string, commit: SaleCommit): Promise<'saved' | 'stale'> {
  const expected = JSON.stringify(commit.stock.map((line) => [line.id, line.rev, line.stock]));
  const { record } = commit;
  const updated = commit.updatedProducts || [];
  const removed = commit.removedProducts || [];
  // Every product about to be written must be as it was read.
  const revisions = [
    ...commit.stock.map((line) => [line.id, line.rev]),
    ...updated.map((line) => [line.product.id, line.rev]),
    ...removed.map((line) => [line.id, line.rev]),
  ];
  const seq = commit.seq || 0;
  const tombstones = (kind: 'p' | 's', ids: string[]) =>
    db
      .prepare(
        `INSERT INTO biz_deleted (business_id, kind, id, changed) SELECT ?, ?, value, ? FROM json_each(?) WHERE true
         ON CONFLICT (business_id, kind, id) DO UPDATE SET changed = excluded.changed`
      )
      .bind(businessId, kind, seq, JSON.stringify(ids));
  const productRow = (sku: VendorSku) => [
    sku.id,
    sku.sku_code,
    productNameKey(sku.name),
    sku.units_remaining,
    sku,
    productNameKey(sku.barcode) || null,
    productNameKey(sku.previous_code) || null,
  ];
  // json() of a non-JSON word raises an error, which rolls the whole batch back without writing a guard row.
  const statements = [
    db
      .prepare(
        `SELECT CASE WHEN
           (SELECT COUNT(*) FROM json_each(?1) AS e CROSS JOIN biz_products AS p
              ON p.business_id = ?2 AND p.id = json_extract(e.value, '$[0]') AND p.rev = json_extract(e.value, '$[1]')) = ?3
           AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND sale_uuid = ?4)
           AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND receipt_id = ?5)
           ${record ? 'AND EXISTS (SELECT 1 FROM vendor_states WHERE uid = ?2 AND updated = ?6)' : ''}
         THEN 1 ELSE json('${STALE}') END`
      )
      .bind(
        JSON.stringify(revisions),
        businessId,
        revisions.length,
        commit.saleUuid ?? null,
        commit.receiptId ?? null,
        ...(record ? [record.expected] : [])
      ),
  ];
  if (commit.stock.length > 0) {
    statements.push(
      db
        .prepare(
          `UPDATE biz_products SET stock = json_extract(e.value, '$[2]'), rev = biz_products.rev + 1, changed = ?,
             doc = json_set(biz_products.doc, '$.updated', coalesce(?, json_extract(biz_products.doc, '$.updated')))
           FROM json_each(?) AS e
           WHERE biz_products.business_id = ? AND biz_products.id = json_extract(e.value, '$[0]')
             AND biz_products.id IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`
        )
        .bind(seq, commit.stamp ?? null, expected, businessId, expected)
    );
  }
  if (commit.replace) {
    statements.push(
      db.prepare('DELETE FROM biz_products WHERE business_id = ?').bind(businessId),
      db.prepare('DELETE FROM biz_sales WHERE business_id = ?').bind(businessId),
      db.prepare('DELETE FROM biz_deleted WHERE business_id = ?').bind(businessId)
    );
  }
  // Removals first, so a freed code can be given to another product in the same save.
  if (removed.length > 0) {
    statements.push(
      db
        .prepare('DELETE FROM biz_products WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))')
        .bind(businessId, JSON.stringify(removed.map((line) => line.id))),
      tombstones('p', removed.map((line) => line.id))
    );
  }
  // Chunked for D1's value size limit. The IN list makes each row a primary key lookup;
  // without it SQLite walks every product the business has.
  for (const chunk of jsonChunks(updated.map((line) => productRow(line.product)))) {
    statements.push(
      db
        .prepare(
          `UPDATE biz_products SET sku_code = json_extract(e.value, '$[1]'), name_key = json_extract(e.value, '$[2]'),
             stock = json_extract(e.value, '$[3]'), doc = json_extract(e.value, '$[4]'), rev = biz_products.rev + 1,
             barcode_key = json_extract(e.value, '$[5]'), prev_code_key = json_extract(e.value, '$[6]'), changed = ?
           FROM json_each(?) AS e
           WHERE biz_products.business_id = ? AND biz_products.id = json_extract(e.value, '$[0]')
             AND biz_products.id IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`
        )
        .bind(seq, chunk, businessId, chunk)
    );
  }
  for (const chunk of jsonChunks((commit.newProducts || []).map(productRow))) {
    statements.push(
      db
        .prepare(
          `INSERT INTO biz_products (business_id, id, sku_code, name_key, stock, doc, barcode_key, prev_code_key, changed)
           SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                  json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'),
                  json_extract(value, '$[6]'), ?
           FROM json_each(?)`
        )
        .bind(businessId, seq, chunk)
    );
  }
  for (const chunk of jsonChunks(commit.sales.map(saleRow))) {
    statements.push(
      db
        .prepare(
          `INSERT INTO biz_sales (business_id, id, receipt_id, sale_uuid, payment_ref, c2b_ref, shift_id, repaid_on, doc, credit_of, changed)
           SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                  json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'),
                  json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), ?
           FROM json_each(?)`
        )
        .bind(businessId, seq, chunk)
    );
  }
  if (commit.updatedSales?.length) {
    statements.push(
      db
        .prepare(
          `UPDATE biz_sales SET receipt_id = json_extract(e.value, '$[1]'), sale_uuid = json_extract(e.value, '$[2]'),
             payment_ref = json_extract(e.value, '$[3]'), c2b_ref = json_extract(e.value, '$[4]'),
             shift_id = json_extract(e.value, '$[5]'), repaid_on = json_extract(e.value, '$[6]'),
             doc = json_extract(e.value, '$[7]'), credit_of = json_extract(e.value, '$[8]'), changed = ?
           FROM json_each(?) AS e
           WHERE biz_sales.business_id = ? AND biz_sales.id = json_extract(e.value, '$[0]')
             AND biz_sales.id IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`
        )
        .bind(seq, JSON.stringify(commit.updatedSales.map(saleRow)), businessId, JSON.stringify(commit.updatedSales.map(saleRow)))
    );
  }
  if (commit.removedSaleIds?.length) {
    statements.push(
      db
        .prepare('DELETE FROM biz_sales WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))')
        .bind(businessId, JSON.stringify(commit.removedSaleIds)),
      tombstones('s', commit.removedSaleIds)
    );
  }
  if (record) {
    statements.push(
      db
        .prepare('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')
        .bind(record.payload, record.next, businessId, record.expected)
    );
  }
  try {
    await runBatch(db, statements);
    return 'saved';
  } catch (err) {
    if (/malformed JSON/i.test(err instanceof Error ? err.message : String(err))) return 'stale';
    throw err;
  }
}

export const PRODUCT_PAGE = 1000;
/** A device keeps this many of the latest sale lines, as many as the single record holds. */
export const SALE_PAGE = 2000;
const DELETED_PAGE = 1000;

export interface RowCursors {
  p: [number, string];
  /** Absent on a device's first read, which takes only the latest sales. */
  s: [number, string] | null;
  d: [number, string, string];
}

/** Rows changed since the cursors, oldest change first. Each query reads only what it returns. */
export async function readRowChanges(db: Db, businessId: string, cursors: RowCursors) {
  const sales = cursors.s
    ? db
        .prepare(
          'SELECT id, doc, changed FROM biz_sales WHERE business_id = ? AND (changed, id) > (?, ?) ORDER BY changed, id LIMIT ?'
        )
        .bind(businessId, ...cursors.s, SALE_PAGE)
    : db
        .prepare('SELECT id, doc, changed FROM biz_sales WHERE business_id = ? ORDER BY changed DESC, id DESC LIMIT ?')
        .bind(businessId, SALE_PAGE);
  const results = await runBatch(db, [
    db
      .prepare(
        'SELECT id, sku_code, stock, doc, changed FROM biz_products WHERE business_id = ? AND (changed, id) > (?, ?) ORDER BY changed, id LIMIT ?'
      )
      .bind(businessId, ...cursors.p, PRODUCT_PAGE),
    sales,
    db
      .prepare(
        'SELECT kind, id, changed FROM biz_deleted WHERE business_id = ? AND (changed, kind, id) > (?, ?, ?) ORDER BY changed, kind, id LIMIT ?'
      )
      .bind(businessId, ...cursors.d, DELETED_PAGE),
  ]);
  const products = (results[0]?.results || []) as unknown as Array<ProductRow & { changed: number }>;
  const saleRows = (results[1]?.results || []) as unknown as Array<{ id: string; doc: string; changed: number }>;
  const deleted = (results[2]?.results || []) as unknown as Array<{ kind: 'p' | 's'; id: string; changed: number }>;
  const lastProduct = products[products.length - 1];
  const lastSale = cursors.s ? saleRows[saleRows.length - 1] : undefined;
  const lastDeleted = deleted[deleted.length - 1];
  return {
    products: products.map((row) => ({
      changed: row.changed,
      row: { ...(JSON.parse(row.doc) as VendorSku), id: row.id, sku_code: row.sku_code, units_remaining: row.stock },
    })),
    sales: saleRows.map((row) => ({ changed: row.changed, row: JSON.parse(row.doc) as VendorSale })),
    deleted,
    next: {
      p: (lastProduct ? [lastProduct.changed, lastProduct.id] : cursors.p) as [number, string],
      s: (lastSale ? [lastSale.changed, lastSale.id] : cursors.s) as [number, string] | null,
      d: (lastDeleted ? [lastDeleted.changed, lastDeleted.kind, lastDeleted.id] : cursors.d) as [number, string, string],
    },
    more:
      products.length === PRODUCT_PAGE ||
      deleted.length === DELETED_PAGE ||
      (Boolean(cursors.s) && saleRows.length === SALE_PAGE),
  };
}
