import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://tax.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const PATH = '/api/v2/business/taxonomy/assignments';
const RICE = 'shp.flour-cereals-and-grains.rice';

test('a business files its products; sales and returns keep the category they were sold under', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['biz_b', 'tok_b'], ['adm', 'tok_adm']]) seedOwnerBusiness(sqlite, { uid, token });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid IN ('biz_a','biz_b')").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  assert.equal((await call(env, 'PUT', PATH, undefined, { sku_ids: ['s1'], category_id: RICE })).status, 401);
  assert.equal((await call(env, 'PUT', PATH, 'tok_a', { sku_ids: ['s1'], category_id: 'phm.nope' })).status, 400);
  assert.equal((await call(env, 'PUT', PATH, 'tok_a', { sku_ids: [], category_id: RICE })).status, 400);
  const set = await call(env, 'PUT', PATH, 'tok_a', { sku_ids: ['s1', 's2'], category_id: RICE });
  assert.equal(set.status, 200, JSON.stringify(set.json));

  const mine = await call(env, 'GET', PATH, 'tok_a');
  assert.equal(mine.json.assignments.length, 2, JSON.stringify(mine.json));
  assert.equal(mine.json.assignments[0].name, 'Rice');
  assert.equal(mine.json.assignments[0].department, 'Flour, cereals and grains');
  assert.deepEqual((await call(env, 'GET', PATH, 'tok_b')).json.assignments, []);

  sqlite
    .prepare(
      `INSERT INTO vendor_listings (id, vendor_uid, vendor_username, business_type, shop_name, county, town, exact_location, product, category, unit, price, units_remaining, updated)
       VALUES ('biz_a:s1', 'biz_a', 'a', 'Shopping', 'A', 'Nairobi', 'CBD', 'Main St', 'Rice 1kg', 'Shopping', 'pcs', 200, 5, '2026-12-26T00:00:00Z')`
    )
    .run();
  const feed = await call(env, 'GET', '/api/marketplace/storefront');
  assert.equal(feed.json.listings[0].shelf_category, 'Rice', JSON.stringify(feed.json).slice(0, 400));
  assert.equal(feed.json.listings[0].department, 'Flour, cereals and grains');

  const line = (id: string, sale: string, creditOf: string | null) =>
    sqlite.prepare(
      `INSERT INTO vendor_sale_lines (business_id, id, sale_id, sku_id, sku_name, credit_note_of_sale_id, updated_at)
       VALUES ('biz_a', ?, ?, 's1', 'Rice 1kg', ?, '2026-12-26T00:00:00Z')`
    ).run(id, sale, creditOf);
  const read = (id: string) =>
    sqlite.prepare('SELECT category_name_snapshot AS name, category_snapshot_source AS source FROM vendor_sale_lines WHERE id = ?').get(id) as { name: string | null; source: string | null };
  line('l1', 'sale1', null);
  assert.deepEqual({ ...read('l1') }, { name: 'Rice', source: 'server' });

  await call(env, 'PUT', PATH, 'tok_a', { sku_ids: ['s1'], category_id: 'shp.flour-cereals-and-grains' });
  sqlite.prepare("UPDATE vendor_sale_lines SET qty = 2 WHERE id = 'l1'").run();
  line('l2', 'note1', 'sale1');
  line('l3', 'sale2', null);
  assert.equal(read('l1').name, 'Rice');
  assert.equal(read('l2').name, 'Rice');
  assert.equal(read('l3').name, 'Flour, cereals and grains');

  assert.equal((await call(env, 'PUT', PATH, 'tok_a', { sku_ids: ['s1', 's2'], category_id: null })).status, 200);
  assert.deepEqual((await call(env, 'GET', PATH, 'tok_a')).json.assignments, []);
});


test('seller can confirm mixed product categories atomically in one batch', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['adm', 'tok_adm']]) seedOwnerBusiness(sqlite, { uid, token });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  const milk = 'shp.dairy-and-eggs.fresh-milk';
  const mixed = [
    { sku_id: 'seller-rice', category_id: RICE },
    { sku_id: 'seller-milk', category_id: milk },
  ];
  assert.equal((await call(env, 'PUT', PATH, undefined, { assignments: mixed })).status, 401);
  const saved = await call(env, 'PUT', PATH, 'tok_a', { assignments: mixed });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.updated, 2);

  const assignments = await call(env, 'GET', PATH, 'tok_a');
  assert.deepEqual(
    assignments.json.assignments.map((row: { sku_id: string; category_id: string }) => [row.sku_id, row.category_id]).sort(),
    [['seller-milk', milk], ['seller-rice', RICE]]
  );

  const rejected = await call(env, 'PUT', PATH, 'tok_a', {
    assignments: [
      { sku_id: 'should-not-save', category_id: RICE },
      { sku_id: 'wrong-vertical', category_id: 'phm.prescription-medicines' },
    ],
  });
  assert.equal(rejected.status, 400);
  const after = await call(env, 'GET', PATH, 'tok_a');
  assert.equal(after.json.assignments.length, 2, 'invalid mixed batch leaves existing classifications untouched');

  const duplicate = await call(env, 'PUT', PATH, 'tok_a', {
    assignments: [
      { sku_id: 'same-product', category_id: RICE },
      { sku_id: 'same-product', category_id: milk },
    ],
  });
  assert.equal(duplicate.status, 400);
});
