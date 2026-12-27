import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { facetsFromListings, shelfOptions, NO_SHELF_FILTER } from '../src/shared/taxonomy/mallFacets.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://mall.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const DEPT = 'shp.flour-cereals-and-grains';
const RICE = `${DEPT}.rice`;

test('Mall filters find older products, show only public facts and follow a product when it moves', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['adm', 'tok_adm']]) seedOwnerBusiness(sqlite, { uid, token });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  const listing = sqlite.prepare(
    `INSERT INTO vendor_listings (id, vendor_uid, vendor_username, business_type, shop_name, county, town, exact_location, product, brand, category, unit, price, units_remaining, updated)
     VALUES (?, 'biz_a', 'a', 'Shopping', 'A', 'Nairobi', 'CBD', 'Main St', ?, ?, 'Shopping', 'pcs', 200, 5, ?)`
  );
  listing.run('biz_a:old', 'Pishori 2kg', 'Mwea', '2026-01-01T00:00:00Z');
  // More than one page of newer listings.
  for (let i = 0; i < 401; i += 1) listing.run(`biz_a:n${i}`, `Item ${i}`, '', '2026-12-26T00:00:00Z');
  const file = (category_id: string | null) =>
    call(env, 'PUT', '/api/v2/business/taxonomy/assignments', 'tok_a', { sku_ids: ['old'], category_id });
  assert.equal((await file(RICE)).status, 200);
  // The business's own name for the category is private.
  sqlite.prepare("UPDATE business_categories SET display_name_override = 'Back shelf margin 40' WHERE business_id = 'biz_a'").run();

  const feed = async (query = '') => (await call(env, 'GET', `/api/marketplace/storefront${query}`)).json;
  const all = await feed();
  assert.deepEqual(all.facets, [{ department_id: DEPT, department: 'Flour, cereals and grains', category_id: RICE, category: 'Rice', brand: 'Mwea' }]);
  assert.ok(!all.listings.some((l: { id: string }) => l.id === 'biz_a:old'), 'too old for the unfiltered page');

  for (const query of [`?department=${DEPT}`, `?department=${DEPT}&shelf=${RICE}&brand=mwea`, '?brand=Mwea']) {
    const found = await feed(query);
    assert.deepEqual(found.listings.map((l: { id: string }) => l.id), ['biz_a:old'], query);
    assert.equal(found.listings[0].shelf_category, 'Rice');
    assert.ok(!JSON.stringify(found).includes('margin'), 'no private wording');
    assert.ok(!Object.keys(found.listings[0]).some((k) => /cost|supplier_name|profit/.test(k)));
  }
  assert.deepEqual((await feed(`?department=${DEPT}&q=rice`)).listings.length, 1, 'search matches the category name');
  assert.deepEqual((await feed("?department=x'%20OR%201=1--")).listings, []);

  assert.equal((await file('shp.dairy-and-eggs')).status, 200);
  assert.deepEqual((await feed(`?department=${DEPT}`)).listings, []);
  assert.equal((await feed('?department=shp.dairy-and-eggs')).listings.length, 1);
});

test('brand and category chips follow the chosen department', () => {
  const facets = facetsFromListings([
    { department_id: 'd1', department: 'Cereals', shelf_category_id: 'rice', shelf_category: 'Rice', brand: 'Mwea' },
    { department_id: 'd1', department: 'Cereals', shelf_category_id: 'flour', shelf_category: 'Flour', brand: 'Ajab' },
    { department_id: 'd2', department: 'Dairy', shelf_category_id: 'd2', shelf_category: 'Dairy', brand: 'KCC' },
    { brand: 'Unfiled' },
  ]);
  assert.deepEqual(shelfOptions(facets, NO_SHELF_FILTER).brands, []);
  const rice = shelfOptions(facets, { department: 'd1', category: 'rice', brand: '' });
  assert.deepEqual(rice.categories.map((c) => c.name), ['Flour', 'Rice']);
  assert.deepEqual(rice.brands.map((b) => b.name), ['Mwea']);
  assert.deepEqual(shelfOptions(facets, { department: 'd2', category: '', brand: '' }).categories, []);
});

test('a sale changes stock without rewriting the search index', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(
    JSON.stringify({ business_type: 'Shopping', shop_name: 'A', county: 'Nairobi', town: 'CBD', exact_location: 'Main St' })
  );
  const added = await call(env, 'POST', '/api/business/skus/bulk', 'tok_a', {
    upserts: [{ name: 'Rice 1kg', category: 'Shopping', unit: 'pcs', cost_price: 100, sell_price: 150, units_remaining: 10, published: true }],
  });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  const index = () => sqlite.prepare('SELECT rowid, listing_id FROM vendor_listings_fts ORDER BY rowid').all();
  const stock = () => (sqlite.prepare('SELECT id, units_remaining FROM vendor_listings').get() as { id: string; units_remaining: number });
  const before = index();
  assert.equal(before.length, 1);
  const skuId = stock().id.split(':')[1];
  const sold = await call(env, 'POST', '/api/business/sales', 'tok_a', {
    items: [{ sku_id: skuId, qty: 1, unit_price: 150 }], channel: 'manual', payment_method: 'cash',
  });
  assert.equal(sold.status, 200, JSON.stringify(sold.json));
  assert.equal(stock().units_remaining, 9);
  assert.deepEqual(index(), before);
});
