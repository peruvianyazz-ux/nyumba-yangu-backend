import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { commitSale, readSaleContext } from '../worker/modules/rowStore/salesStore.ts';

const BIZ = 'biz_rows';

/** A D1 stand-in that runs each batch as one transaction and counts round trips and statements. */
function setup(products: number) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0116_row_store_products_sales', '0117_row_store_sale_mpesa_code', '0118_row_store_shift_and_repayment_lookup', '0119_row_store_product_name_lookup', '0120_row_store_barcode_and_credit_note_lookup', '0122_row_store_change_tracking']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}.sql`, import.meta.url), 'utf8'));
  }
  const insert = sqlite.prepare('INSERT INTO biz_products (business_id, id, sku_code, stock, doc) VALUES (?, ?, ?, 10, ?)');
  for (let i = 0; i < products; i += 1) insert.run(BIZ, `p${i}`, `SKU-${i}`, JSON.stringify({ id: `p${i}`, name: `Item ${i}` }));
  const count = { trips: 0, statements: 0 };
  const statement = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => statement(sql, next),
    execute: () => ({ results: sqlite.prepare(sql).all(...args) }),
  });
  const db = {
    prepare: (sql: string) => statement(sql),
    async batch(statements: Array<ReturnType<typeof statement>>) {
      count.trips += 1;
      count.statements += statements.length;
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => s.execute());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as Parameters<typeof commitSale>[0];
  return { sqlite, db, count };
}

const sale = (id: string, saleUuid?: string) =>
  ({ id, sku_id: 'p0', qty: 1, ...(saleUuid ? { sale_uuid: saleUuid, receipt_id: `r_${saleUuid}` } : {}) }) as unknown as Parameters<typeof commitSale>[2]['sales'][number];

async function sell(db: Parameters<typeof commitSale>[0], ids: string[], saleUuid: string) {
  const ctx = await readSaleContext(db, BIZ, { productIds: ids, saleUuid, receiptId: `r_${saleUuid}` });
  const stock = ids.map((id) => ({ id, rev: ctx.products.get(id)!.rev, stock: ctx.products.get(id)!.product.units_remaining - 1 }));
  return commitSale(db, BIZ, { stock, sales: ids.map((id) => sale(`${saleUuid}_${id}`, saleUuid)), saleUuid, receiptId: `r_${saleUuid}` });
}

const stockOf = (sqlite: DatabaseSync, id: string) =>
  (sqlite.prepare('SELECT stock FROM biz_products WHERE business_id = ? AND id = ?').get(BIZ, id) as { stock: number }).stock;

test('a sale of 1 item and of 200 items cost the same two round trips', async () => {
  for (const size of [1, 200]) {
    const { sqlite, db, count } = setup(1000);
    assert.equal(await sell(db, Array.from({ length: size }, (_, i) => `p${i}`), 's1'), 'saved');
    assert.deepEqual(count, { trips: 2, statements: 5 });
    assert.equal(stockOf(sqlite, `p${size - 1}`), 9);
    assert.equal(stockOf(sqlite, 'p999'), 10, 'unsold products are not touched');
  }
});

test('a sale reads and writes by index, never by scanning the catalogue', () => {
  const { sqlite } = setup(5);
  const plans = [
    'SELECT doc FROM biz_products WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND sale_uuid = ?',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND receipt_id = ?',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND payment_ref = ?',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND c2b_ref = ?',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND shift_id = ?',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND repaid_on >= ?',
    'SELECT id FROM biz_products WHERE business_id = ? AND name_key IN (SELECT value FROM json_each(?))',
    'SELECT id FROM biz_products WHERE business_id = ? AND barcode_key IN (SELECT value FROM json_each(?))',
    'SELECT id FROM biz_products WHERE business_id = ? AND prev_code_key IN (SELECT value FROM json_each(?))',
    'SELECT doc FROM biz_sales WHERE business_id = ? AND credit_of IN (SELECT value FROM json_each(?))',
    'SELECT id FROM biz_products WHERE business_id = ? AND sku_code COLLATE NOCASE IN (SELECT value FROM json_each(?))',
  ].map((sql) => sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('b', '[]').map((r) => String(r.detail)).join(' | '));
  for (const plan of plans) assert.doesNotMatch(plan, /SCAN biz_/, plan);
  // What a device asks for after its first read must start at its position, not walk the table.
  for (const [sql, args] of [
    ['SELECT doc FROM biz_products WHERE business_id = ? AND (changed, id) > (?, ?) ORDER BY changed, id LIMIT 10', ['b', 1, '']],
    ['SELECT doc FROM biz_sales WHERE business_id = ? AND (changed, id) > (?, ?) ORDER BY changed, id LIMIT 10', ['b', 1, '']],
    ['SELECT doc FROM biz_sales WHERE business_id = ? ORDER BY changed DESC, id DESC LIMIT 10', ['b']],
    ['SELECT id FROM biz_deleted WHERE business_id = ? AND (changed, kind, id) > (?, ?, ?) ORDER BY changed, kind, id LIMIT 10', ['b', 1, '', '']],
  ] as const) {
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => String(r.detail)).join(' | ');
    assert.doesNotMatch(plan, /SCAN biz_|TEMP B-TREE/, plan);
  }
});

test('two tills selling the same item cannot overwrite each other, and nothing partial is written', async () => {
  const { sqlite, db } = setup(3);
  const first = await readSaleContext(db, BIZ, { productIds: ['p0', 'p1'] });
  assert.equal(await sell(db, ['p1'], 'other'), 'saved');
  const stock = ['p0', 'p1'].map((id) => ({ id, rev: first.products.get(id)!.rev, stock: 9 }));
  assert.equal(await commitSale(db, BIZ, { stock, sales: [sale('late')], saleUuid: 'late' }), 'stale');
  assert.equal(stockOf(sqlite, 'p0'), 10);
  assert.equal(stockOf(sqlite, 'p1'), 9);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM biz_sales').get() as { n: number }).n, 1);
});

test('a repeated sale is found and not recorded twice', async () => {
  const { sqlite, db } = setup(2);
  assert.equal(await sell(db, ['p0'], 'same'), 'saved');
  const again = await readSaleContext(db, BIZ, { productIds: ['p0'], saleUuid: 'same' });
  assert.equal(again.matches.length, 1);
  assert.equal(await sell(db, ['p0'], 'same'), 'stale');
  assert.equal(stockOf(sqlite, 'p0'), 9);
});

test('a payment code is found whether it was saved as the reference or the M-Pesa code', async () => {
  const { db } = setup(1);
  const line = { ...sale('m1'), payment_reference: 'abc123', c2b_trans_id: 'XYZ789' } as ReturnType<typeof sale>;
  assert.equal(await commitSale(db, BIZ, { stock: [], sales: [line] }), 'saved');
  for (const ref of ['ABC123', 'XYZ789']) {
    assert.equal((await readSaleContext(db, BIZ, { productIds: [], paymentRefs: [ref] })).matches.length, 1, ref);
  }
});
