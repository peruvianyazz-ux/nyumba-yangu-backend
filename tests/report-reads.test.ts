import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: 'Bearer tok_a' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://maze.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

test('the business summary does not load the product list of a row-store business', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
  (env as { ROW_STORE_MOVES?: string }).ROW_STORE_MOVES = 'on';
  assert.equal((await call(env, 'GET', '/api/business/state')).status, 200);
  const rice = { id: 'rice', name: 'Rice 1kg', cost_price: 100, sell_price: 150, units_remaining: 10 };
  assert.equal((await call(env, 'POST', '/api/business/skus/bulk', { upserts: [rice] })).status, 200);
  assert.equal((await call(env, 'POST', '/api/business/sales', { items: [{ sku_id: 'rice', qty: 2, unit_price: 150 }], payment_method: 'cash' })).status, 200);

  const queries: string[] = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => {
    queries.push(sql.replace(/\s+/g, ' '));
    return prepare(sql);
  }) as typeof env.DB.prepare;
  const summary = await call(env, 'GET', '/api/business/erp/summary');
  assert.equal(summary.status, 200, JSON.stringify(summary.json));
  assert.ok(queries.some((q) => q.startsWith('SELECT doc FROM biz_sales')), 'sales are still read');
  assert.deepEqual(queries.filter((q) => /FROM biz_products WHERE business_id = \?$/.test(q)), []);
});

test('a sale updates listing stock without naming price, and a price change still reaches the listing', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(
    JSON.stringify({ business_type: 'Shopping', county: 'Nairobi', town: 'CBD', exact_location: 'Main St' }));
  const rice = { id: 'rice', name: 'Rice 1kg', cost_price: 100, sell_price: 150, units_remaining: 10 };
  assert.equal((await call(env, 'POST', '/api/business/skus/bulk', { upserts: [rice] })).status, 200);
  const listing = () => ({ ...(sqlite.prepare("SELECT price, units_remaining AS units FROM vendor_listings WHERE id = 'biz_a:rice'").get() as object) });

  const queries: string[] = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => {
    queries.push(sql.replace(/\s+/g, ' '));
    return prepare(sql);
  }) as typeof env.DB.prepare;
  assert.equal((await call(env, 'POST', '/api/business/sales', { items: [{ sku_id: 'rice', qty: 2, unit_price: 150 }], payment_method: 'cash' })).status, 200);
  assert.deepEqual(listing(), { price: 150, units: 8 });
  assert.ok(queries.some((q) => q.startsWith('UPDATE vendor_listings SET units_remaining')));
  assert.deepEqual(queries.filter((q) => /UPDATE vendor_listings SET units_remaining.*[ ,]price =/.test(q)), []);

  sqlite.prepare("UPDATE vendor_listings SET price = 1 WHERE id = 'biz_a:rice'").run();
  assert.equal((await call(env, 'POST', '/api/business/sales', { items: [{ sku_id: 'rice', qty: 1, unit_price: 150 }], payment_method: 'cash' })).status, 200);
  assert.deepEqual(listing(), { price: 150, units: 7 });
});
