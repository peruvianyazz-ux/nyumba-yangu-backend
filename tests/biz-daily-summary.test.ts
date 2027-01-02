import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function setup() {
  const db = new DatabaseSync(':memory:');
  applySqliteMigrations(db);
  const add = db.prepare('INSERT INTO biz_sales (business_id, id, doc) VALUES (?, ?, ?)');
  const line = (over: object = {}) =>
    JSON.stringify({ date: '2027-01-01', sku_id: 'p1', qty: 2, total: 20.1, cost_price: 4.05, profit: 12, tax_amount: 2.77, taxable_amount: 17.33, ...over });
  const day = () =>
    db.prepare('SELECT lines, qty, total_minor, cost_minor, profit_minor, tax_minor FROM biz_daily WHERE business_id = ?').all('b').map((r) => ({ ...r }));
  return { db, line, day, add: (id: string, over?: object) => add.run('b', id, line(over)) };
}

const one = { lines: 1, qty: 2, total_minor: 2010, cost_minor: 810, profit_minor: 1200, tax_minor: 277 };
const none = { lines: 0, qty: 0, total_minor: 0, cost_minor: 0, profit_minor: 0, tax_minor: 0 };

test('sales add up per product and day, and a void takes its line back out', () => {
  const { db, day, add } = setup();
  add('a');
  add('b');
  assert.deepEqual(day(), [{ lines: 2, qty: 4, total_minor: 4020, cost_minor: 1620, profit_minor: 2400, tax_minor: 554 }]);
  db.prepare("DELETE FROM biz_sales WHERE id = 'b'").run();
  assert.deepEqual(day(), [one]);
});

test('a return subtracts from the totals', () => {
  const { day, add } = setup();
  add('a');
  add('r', { rcpt_ty_cd: 'R' });
  assert.deepEqual(day(), [{ ...none, lines: 2 }]);
});

test('an edit moves the figures, and an edit that changes none writes nothing', () => {
  const { db, day, add, line } = setup();
  add('a');
  const update = db.prepare("UPDATE biz_sales SET doc = ? WHERE id = 'a'");
  const before = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  update.run(line({ etims: { status: 'SENT' } }));
  assert.equal((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n - before, 1);
  update.run(line({ qty: 1, total: 10.05 }));
  assert.deepEqual(day(), [{ ...one, qty: 1, total_minor: 1005, cost_minor: 405 }]);
});

test('the main location cannot be stored twice', () => {
  const { db } = setup();
  assert.throws(() => db.prepare("INSERT INTO biz_stock_levels (business_id, product_id) VALUES ('b', 'p1')").run(), /CHECK/);
});
