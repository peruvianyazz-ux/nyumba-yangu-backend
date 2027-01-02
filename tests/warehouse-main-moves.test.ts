import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

let key = 0;
async function post(env: TestEnv, path: string, body: Record<string, unknown>) {
  const res = await workerApp.fetch(
    new Request(`https://stock.test/api/v2/warehouse/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'maze-web', Authorization: 'Bearer tok_a' },
      body: JSON.stringify({ idempotency_key: `move-key-${++key}`, ...body }),
    }),
    env
  );
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

function rowShop() {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  // The helper seeds a few accounts; without them the full system chart is created on first use.
  sqlite.prepare("DELETE FROM coa_accounts WHERE business_id = 'biz_a'").run();
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json', payload = ? WHERE uid = 'biz_a'")
    .run(JSON.stringify({ rows_store: true, row_seq: 1, skus: [], sales: [] }));
  sqlite.prepare("INSERT INTO biz_products (business_id, id, sku_code, name_key, stock, doc) VALUES ('biz_a', 'rice', 'A-001', 'rice', 10, ?)")
    .run(JSON.stringify({ name: 'Rice', cost_price: 100, category: 'General' }));
  const now = new Date().toISOString();
  sqlite.prepare("INSERT INTO warehouses (id, business_id, branch_id, code, name, is_default, active, created_at, updated_at) VALUES ('store2', 'biz_a', 'main', 'S2', 'Back store', 0, 1, ?, ?)")
    .run(now, now);
  const main = () => (sqlite.prepare("SELECT stock, changed FROM biz_products WHERE id = 'rice'").get() as { stock: number; changed: number });
  const level = (warehouse: string) =>
    (sqlite.prepare("SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_a' AND sku_id = 'rice' AND warehouse_id = ?").get(warehouse) as { qty: number } | undefined)?.qty;
  return { sqlite, env, main, level };
}

const transfer = (qty: number, from = 'default', to = 'store2') => ({
  from_branch_id: 'main', from_warehouse_id: from, to_branch_id: 'main', to_warehouse_id: to,
  lines: [{ sku_id: 'rice', qty_requested: qty }],
});

test('stock moves out of the main location and back, changing the product each way', async () => {
  const { env, main, level } = rowShop();
  const made = await post(env, 'transfers', transfer(4));
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const id = made.json.transfer?.id ?? made.json.order?.id;
  assert.equal(main().stock, 10, 'a hold does not move stock');
  const sent = await post(env, `transfers/${id}/dispatch`, {});
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.deepEqual([main().stock, main().changed > 0, level('default')], [6, true, 6]);
  const got = await post(env, `transfers/${id}/receive`, {});
  assert.equal(got.status, 200, JSON.stringify(got.json));
  assert.deepEqual([main().stock, level('store2')], [6, 4]);

  const back = await post(env, 'transfers', transfer(3, 'store2', 'default'));
  assert.equal(back.status, 201, JSON.stringify(back.json));
  const backId = back.json.transfer?.id ?? back.json.order?.id;
  assert.equal((await post(env, `transfers/${backId}/dispatch`, {})).status, 200);
  assert.equal((await post(env, `transfers/${backId}/receive`, {})).status, 200);
  assert.deepEqual([main().stock, level('store2')], [9, 1]);
});

test('more than the main location holds cannot be reserved or sent', async () => {
  const { sqlite, env, main } = rowShop();
  const tooMuch = await post(env, 'transfers', transfer(11));
  assert.ok(tooMuch.status >= 400, JSON.stringify(tooMuch.json));
  const made = await post(env, 'transfers', transfer(8));
  const id = made.json.transfer?.id ?? made.json.order?.id;
  // The shop sells most of it before the goods leave.
  sqlite.prepare("UPDATE biz_products SET stock = 5 WHERE id = 'rice'").run();
  const sent = await post(env, `transfers/${id}/dispatch`, {});
  assert.ok(sent.status >= 400, JSON.stringify(sent.json));
  assert.equal(main().stock, 5);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM inventory_movements').get() as { n: number }).n, 0);
});
