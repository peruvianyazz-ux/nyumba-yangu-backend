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
  paymentRef?: string;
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
    ['payment_ref', lookup.paymentRef],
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
  sales: VendorSale[];
  saleUuid?: string;
  receiptId?: string;
  paymentRef?: string;
}

const STALE = 'biz_sale_stale';

/** Both halves need D1's batch: it is one round trip and one transaction. */
function runBatch(db: Db, statements: Parameters<NonNullable<Db['batch']>>[0]) {
  if (!db.batch) throw new Error('The sales row store needs a database with batch support.');
  return db.batch(statements);
}

/**
 * Writes the sale in one transaction: only the sold products and the new sale lines.
 * Returns 'stale' and writes nothing if a product changed or the same sale landed first.
 */
export async function commitSale(db: Db, businessId: string, commit: SaleCommit): Promise<'saved' | 'stale'> {
  const expected = JSON.stringify(commit.stock.map((line) => [line.id, line.rev, line.stock]));
  const lines = JSON.stringify(
    commit.sales.map((sale) => [sale.id, commit.receiptId ?? null, commit.saleUuid ?? null, commit.paymentRef ?? null, sale])
  );
  // json() of a non-JSON word raises an error, which rolls the whole batch back without writing a guard row.
  const guard = db
    .prepare(
      `SELECT CASE WHEN
         (SELECT COUNT(*) FROM json_each(?1) AS e JOIN biz_products AS p
            ON p.business_id = ?2 AND p.id = json_extract(e.value, '$[0]') AND p.rev = json_extract(e.value, '$[1]')) = ?3
         AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND sale_uuid = ?4)
         AND NOT EXISTS (SELECT 1 FROM biz_sales WHERE business_id = ?2 AND receipt_id = ?5)
       THEN 1 ELSE json('${STALE}') END`
    )
    .bind(expected, businessId, commit.stock.length, commit.saleUuid ?? null, commit.receiptId ?? null);
  const updateStock = db
    .prepare(
      `UPDATE biz_products SET stock = json_extract(e.value, '$[2]'), rev = biz_products.rev + 1
       FROM json_each(?) AS e
       WHERE biz_products.business_id = ? AND biz_products.id = json_extract(e.value, '$[0]')`
    )
    .bind(expected, businessId);
  const insertLines = db
    .prepare(
      `INSERT INTO biz_sales (business_id, id, receipt_id, sale_uuid, payment_ref, doc)
       SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
              json_extract(value, '$[3]'), json_extract(value, '$[4]')
       FROM json_each(?)`
    )
    .bind(businessId, lines);
  try {
    await runBatch(db, [guard, updateStock, insertLines]);
    return 'saved';
  } catch (err) {
    if (/malformed JSON/i.test(err instanceof Error ? err.message : String(err))) return 'stale';
    throw err;
  }
}
