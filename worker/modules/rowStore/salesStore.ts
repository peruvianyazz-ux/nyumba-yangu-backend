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
}

interface ProductRow {
  id: string;
  sku_code: string;
  stock: number;
  rev: number;
  doc: string;
}

export async function readSaleContext(db: Db, businessId: string, lookup: SaleLookup): Promise<SaleContext> {
  const ids = JSON.stringify([...new Set(lookup.productIds)]);
  const statements = [
    db
      .prepare(
        'SELECT id, sku_code, stock, rev, doc FROM biz_products WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))'
      )
      .bind(businessId, ids),
  ];
  // One branch per value that was given, so each uses its own index and absent values read nothing.
  const wanted: Array<[column: string, value: string | undefined]> = [
    ['sale_uuid', lookup.saleUuid],
    ['receipt_id', lookup.receiptId],
    ...[...new Set(lookup.paymentRefs || [])].slice(0, 4).flatMap((ref): Array<[string, string]> => [
      ['payment_ref', ref],
      ['c2b_ref', ref],
    ]),
  ];
  const given = wanted.filter((entry): entry is [string, string] => Boolean(entry[1]));
  if (given.length > 0) {
    statements.push(
      db
        .prepare(given.map(([column]) => `SELECT id, doc FROM biz_sales WHERE business_id = ? AND ${column} = ?`).join(' UNION '))
        .bind(...given.flatMap(([, value]) => [businessId, value]))
    );
  }
  const [productResult, saleResult] = await runBatch(db, statements);
  const products = new Map<string, StoredProduct>();
  for (const row of (productResult?.results || []) as unknown as ProductRow[]) {
    const product = { ...(JSON.parse(row.doc) as VendorSku), id: row.id, sku_code: row.sku_code, units_remaining: row.stock };
    products.set(row.id, { product, rev: row.rev });
  }
  const matches = ((saleResult?.results || []) as unknown as Array<{ doc: string }>).map((row) => JSON.parse(row.doc) as VendorSale);
  return { products, matches };
}

export interface SaleCommit {
  /** Products sold, with the revision that was read and the stock left after the sale. */
  stock: Array<{ id: string; rev: number; stock: number }>;
  /** New sale lines. */
  sales: VendorSale[];
  /** Lines already stored whose contents changed, such as a tax receipt arriving. */
  updatedSales?: VendorSale[];
  saleUuid?: string;
  receiptId?: string;
  /** Saved in the same transaction as the sale, and refused if it moved since the read. */
  record?: { payload: string; expected: string; next: string };
  stamp?: string;
}

const STALE = 'biz_sale_stale';

/** Both halves need D1's batch: it is one round trip and one transaction. */
function runBatch(db: Db, statements: Parameters<NonNullable<Db['batch']>>[0]) {
  if (!db.batch) throw new Error('The sales row store needs a database with batch support.');
  return db.batch(statements);
}

const upper = (value: unknown) => String(value || '').trim().toUpperCase() || null;

/**
 * Writes the sale in one transaction: only the sold products and the new sale lines.
 * Returns 'stale' and writes nothing if a product or the business record changed, or the same sale landed first.
 */
export async function commitSale(db: Db, businessId: string, commit: SaleCommit): Promise<'saved' | 'stale'> {
  const expected = JSON.stringify(commit.stock.map((line) => [line.id, line.rev, line.stock]));
  const { record } = commit;
  // json() of a non-JSON word raises an error, which rolls the whole batch back without writing a guard row.
  const statements = [
    db
      .prepare(
        `SELECT CASE WHEN
           (SELECT COUNT(*) FROM json_each(?1) AS e JOIN biz_products AS p
              ON p.business_id = ?2 AND p.id = json_extract(e.value, '$[0]') AND p.rev = json_extract(e.value, '$[1]')) = ?3
           AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND sale_uuid = ?4)
           AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND receipt_id = ?5)
           ${record ? 'AND EXISTS (SELECT 1 FROM vendor_states WHERE uid = ?2 AND updated = ?6)' : ''}
         THEN 1 ELSE json('${STALE}') END`
      )
      .bind(
        expected,
        businessId,
        commit.stock.length,
        commit.saleUuid ?? null,
        commit.receiptId ?? null,
        ...(record ? [record.expected] : [])
      ),
  ];
  if (commit.stock.length > 0) {
    statements.push(
      db
        .prepare(
          `UPDATE biz_products SET stock = json_extract(e.value, '$[2]'), rev = biz_products.rev + 1,
             doc = json_set(biz_products.doc, '$.updated', coalesce(?, json_extract(biz_products.doc, '$.updated')))
           FROM json_each(?) AS e
           WHERE biz_products.business_id = ? AND biz_products.id = json_extract(e.value, '$[0]')`
        )
        .bind(commit.stamp ?? null, expected, businessId)
    );
  }
  if (commit.sales.length > 0) {
    const lines = JSON.stringify(
      commit.sales.map((sale) => [
        sale.id,
        sale.receipt_id ?? null,
        sale.sale_uuid ?? null,
        upper(sale.payment_reference),
        upper(sale.c2b_trans_id),
        sale,
      ])
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO biz_sales (business_id, id, receipt_id, sale_uuid, payment_ref, c2b_ref, doc)
           SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                  json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]')
           FROM json_each(?)`
        )
        .bind(businessId, lines)
    );
  }
  if (commit.updatedSales?.length) {
    statements.push(
      db
        .prepare(
          `UPDATE biz_sales SET doc = e.value FROM json_each(?) AS e
           WHERE biz_sales.business_id = ? AND biz_sales.id = json_extract(e.value, '$.id')`
        )
        .bind(JSON.stringify(commit.updatedSales), businessId)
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
