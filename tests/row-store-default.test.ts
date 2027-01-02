import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: 'Bearer tok_a' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://stock.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

const rice = { id: 'rice', name: 'Rice 1kg', cost_price: 100, sell_price: 150, units_remaining: 10 };

for (const seeded of [true, false]) {
  test(`a business ${seeded ? 'on the single record' : 'with no record yet'} moves to biz_* on load, then imports and sells there`, async () => {
    const { sqlite, env } = createTwoBusinessEnv();
    seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
    sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
    if (seeded) sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
    else sqlite.prepare("DELETE FROM vendor_states WHERE uid = 'biz_a'").run();
    if (seeded) assert.equal((await call(env, 'POST', '/api/business/skus/bulk', { upserts: [rice] })).status, 200);
    const stock = () => (sqlite.prepare("SELECT stock FROM biz_products WHERE business_id = 'biz_a' AND id = 'rice'").get() as { stock: number } | undefined)?.stock;
    (env as { ROW_STORE_MOVES?: string }).ROW_STORE_MOVES = 'on';

    const loaded = await call(env, 'GET', '/api/business/state');
    assert.equal(loaded.status, 200, JSON.stringify(loaded.json));
    assert.ok(loaded.json.rows, 'the app is told to read rows');
    assert.equal(stock(), seeded ? 10 : undefined);
    if (!seeded) assert.equal((await call(env, 'POST', '/api/business/skus/bulk', { upserts: [rice] })).status, 200);

    const sold = await call(env, 'POST', '/api/business/sales', { items: [{ sku_id: 'rice', qty: 2, unit_price: 150 }], channel: 'manual', payment_method: 'cash' });
    assert.equal(sold.status, 200, JSON.stringify(sold.json));
    assert.equal(stock(), 8);
    assert.equal((sqlite.prepare("SELECT total_minor FROM biz_daily WHERE business_id = 'biz_a'").get() as { total_minor: number }).total_minor, 30000);
    const rows = await call(env, 'GET', '/api/business/rows');
    assert.deepEqual([rows.json.products.length, rows.json.sales.length], [1, 1]);
  });
}
