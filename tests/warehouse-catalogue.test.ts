import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWarehouseProducts } from '../worker/modules/warehouse/blobStock.ts';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: 'Bearer tok_a' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://stock.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

test('imported products show in the warehouse with their stock, and another business’s do not', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
  const added = await call(env, 'POST', '/api/business/skus/bulk', {
    upserts: [{ id: 'rice', name: 'Rice 1kg', cost_price: 100, sell_price: 150, units_remaining: 10 }],
  });
  assert.equal(added.status, 200, JSON.stringify(added.json));

  const listed = await call(env, 'GET', '/api/v2/warehouse/stock');
  assert.equal(listed.status, 200, JSON.stringify(listed.json));
  assert.deepEqual(
    listed.json.stock.map((r: any) => [r.sku_id, r.branch_id, r.on_hand_qty, r.stock_value_minor]),
    [['rice', 'main', 10, 100000]]
  );
  const rule = await call(env, 'POST', '/api/v2/warehouse/reorder-rules', {
    sku_id: 'rice', reorder_point: 2, reorder_qty: 5, idempotency_key: 'rule-rice-1',
  });
  assert.ok(rule.status < 300, JSON.stringify(rule.json));
  assert.deepEqual((await loadWarehouseProducts(env.DB, 'biz_b', ['rice'])).products, []);
});

test('a row-store business is read from biz_products', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  sqlite
    .prepare("UPDATE vendor_states SET state_mode = 'json', payload = ? WHERE uid = 'biz_a'")
    .run(JSON.stringify({ rows_store: true, skus: [], sales: [] }));
  sqlite
    .prepare("INSERT INTO biz_products (business_id, id, sku_code, name_key, stock, doc) VALUES ('biz_a', 'oil', 'A-001', 'oil', 7, ?)")
    .run(JSON.stringify({ name: 'Oil', cost_price: 50 }));
  const listed = await call(env, 'GET', '/api/v2/warehouse/stock');
  assert.equal(listed.status, 200, JSON.stringify(listed.json));
  assert.deepEqual(listed.json.stock.map((r: any) => [r.sku_id, r.on_hand_qty]), [['oil', 7]]);
  const { products, mainStock } = await loadWarehouseProducts(env.DB, 'biz_a', ['oil', 'absent']);
  assert.deepEqual([products.map((p) => p.cost_price_minor), mainStock?.get('oil')], [[5000], 7]);
});
