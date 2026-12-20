import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness } from './helpers/twoBusiness.ts';

async function call(env: unknown, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(
    new Request(`https://maze-rat.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env as never
  );
  const raw = await res.text();
  let json: Record<string, any> = {};
  try { json = JSON.parse(raw); } catch { /* not json */ }
  return { status: res.status, raw, json };
}

function insertListing(sqlite: any, id: string, vendor: string) {
  const cols = sqlite.prepare('PRAGMA table_info(vendor_listings)').all() as Array<{ name: string; notnull: number; dflt_value: unknown }>;
  const values: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.name === 'id') values[c.name] = id;
    else if (c.name === 'vendor_uid') values[c.name] = vendor;
    else if (c.notnull && c.dflt_value === null) values[c.name] = /price|qty|units|stock|count/.test(c.name) ? 1 : 'x';
  }
  const names = Object.keys(values);
  sqlite.prepare(`INSERT INTO vendor_listings (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...(names.map((n) => values[n]) as never[]));
}

test('mall vendor feed attaches batched review summaries; unrated listings get null, not 0', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'vendor_a', token: 'tok_vendor' });
  seedOwnerBusiness(sqlite, { uid: 'shopper_b', token: 'tok_shopper' });
  seedOwnerBusiness(sqlite, { uid: 'shopper_c', token: 'tok_shopper_c' });
  insertListing(sqlite, 'lst_rated', 'vendor_a');
  insertListing(sqlite, 'lst_plain', 'vendor_a');

  assert.equal((await call(env, 'POST', '/api/marketplace/listings/lst_rated/reviews', 'tok_shopper', { rating: 5 })).status, 200);
  assert.equal((await call(env, 'POST', '/api/marketplace/listings/lst_rated/reviews', 'tok_shopper_c', { rating: 4 })).status, 200);

  const feed = await call(env, 'GET', '/api/market/vendors?limit=50', 'tok_shopper');
  assert.equal(feed.status, 200, feed.raw);
  const rated = feed.json.listings.find((l: any) => l.id === 'lst_rated');
  const plain = feed.json.listings.find((l: any) => l.id === 'lst_plain');
  assert.equal(rated.rating_average, 4.5);
  assert.equal(rated.rating_count, 2);
  assert.equal(plain.rating_average, null);
  assert.equal(plain.rating_count, null);
});
