import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://aisles.test${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const PATH = '/api/v2/business/taxonomy/aisles';

test('businesses manage private shop aisles and map standard categories without changing product categories', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['biz_b', 'tok_b'], ['adm', 'tok_adm']]) {
    seedOwnerBusiness(sqlite, { uid, token });
  }
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid IN ('biz_a','biz_b')").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  assert.equal((await call(env, 'PUT', PATH, undefined, { name: 'Aisle 2', category_ids: [] })).status, 401);
  assert.equal((await call(env, 'PUT', PATH, 'tok_a', { name: '', category_ids: [] })).status, 400);
  const saved = await call(env, 'PUT', PATH, 'tok_a', {
    name: 'Aisle 2 — Dairy & Chilled',
    code: 'A02',
    description: 'Refrigerated products near the back wall',
    category_ids: ['shp.dairy-and-eggs', 'shp.dairy-and-eggs.fresh-milk'],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal((await call(env, 'PUT', PATH, 'tok_a', { name: 'aisle 2 — dairy & chilled', category_ids: [] })).status, 409);

  const mine = await call(env, 'GET', PATH, 'tok_a');
  assert.equal(mine.json.aisles.length, 1, JSON.stringify(mine.json));
  assert.equal(mine.json.aisles[0].name, 'Aisle 2 — Dairy & Chilled');
  assert.deepEqual(
    mine.json.aisles[0].categories.map((c: { category_id: string }) => c.category_id).sort(),
    ['shp.dairy-and-eggs', 'shp.dairy-and-eggs.fresh-milk'].sort()
  );
  assert.deepEqual((await call(env, 'GET', PATH, 'tok_b')).json.aisles, []);

  const aisleId = mine.json.aisles[0].aisle_id;
  const updated = await call(env, 'PUT', PATH, 'tok_a', {
    aisle_id: aisleId,
    name: 'Aisle 2',
    category_ids: ['shp.snacks-and-confectionery'],
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.json));
  const after = await call(env, 'GET', PATH, 'tok_a');
  assert.equal(after.json.aisles[0].name, 'Aisle 2');
  assert.deepEqual(after.json.aisles[0].categories.map((c: { category_id: string }) => c.category_id), ['shp.snacks-and-confectionery']);

  await call(env, 'PUT', '/api/v2/business/taxonomy/assignments', 'tok_a', {
    sku_ids: ['sku1'],
    category_id: 'shp.snacks-and-confectionery',
  });
  sqlite.prepare(
    `INSERT INTO vendor_listings
       (id, vendor_uid, vendor_username, business_type, shop_name, county, town, exact_location, product, category, unit, price, units_remaining, updated)
     VALUES ('biz_a:sku1', 'biz_a', 'a', 'Shopping', 'A', 'Nairobi', 'CBD', 'Main St', 'Potato crisps 100g', 'Shopping', 'pcs', 100, 8, '2026-12-27T00:00:00Z')`
  ).run();
  const feed = await call(env, 'GET', '/api/marketplace/storefront');
  const publicListing = (feed.json.listings || []).find((item: { id: string }) => item.id === 'biz_a:sku1');
  assert.equal(publicListing?.store_aisle, 'Aisle 2');
  assert.equal(publicListing?.store_aisle_code || null, null);

  const categoryRows = sqlite.prepare(
    'SELECT global_category_id, department_id FROM business_categories WHERE business_id = ? ORDER BY global_category_id'
  ).all('biz_a') as Array<{ global_category_id: string; department_id: string }>;
  assert.equal(categoryRows.length, 3);
  assert.ok(categoryRows.every((row) => row.department_id === 'shp.dairy-and-eggs' || row.department_id === 'shp.snacks-and-confectionery'));
});
