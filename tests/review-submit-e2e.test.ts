import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness } from './helpers/twoBusiness.ts';

async function call(env: unknown, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(
    new Request(`https://maze-rev.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env as never
  );
  const raw = await res.text();
  let json: Record<string, any> = {};
  try { json = JSON.parse(raw); } catch { /* not json */ }
  return { status: res.status, raw, json };
}

test('shopper can submit, update and read a product review end to end', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'vendor_a', token: 'tok_vendor' });
  seedOwnerBusiness(sqlite, { uid: 'shopper_b', token: 'tok_shopper' });
  const cols = (sqlite.prepare('PRAGMA table_info(vendor_listings)').all() as Array<{ name: string; notnull: number; dflt_value: unknown }>);
  const values: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.name === 'id') values[c.name] = 'lst_1';
    else if (c.name === 'vendor_uid') values[c.name] = 'vendor_a';
    else if (c.notnull && c.dflt_value === null) values[c.name] = typeof c.name === 'string' && /price|qty|units|stock|count/.test(c.name) ? 1 : 'x';
  }
  const names = Object.keys(values);
  sqlite.prepare(`INSERT INTO vendor_listings (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...(names.map((n) => values[n]) as never[]));

  const first = await call(env, 'POST', '/api/marketplace/listings/lst_1/reviews', 'tok_shopper', { rating: 5, review_text: 'Great' });
  assert.equal(first.status, 200, first.raw);
  assert.equal(first.json.review_count, 1);
  const again = await call(env, 'POST', '/api/marketplace/listings/lst_1/reviews', 'tok_shopper', { rating: 3, review_text: 'Ok' });
  assert.equal(again.status, 200, again.raw);
  assert.equal(again.json.review_count, 1);
  assert.equal(again.json.average_rating, 3);
  const own = await call(env, 'POST', '/api/marketplace/listings/lst_1/reviews', 'tok_vendor', { rating: 5 });
  assert.equal(own.status, 403, own.raw);
  const bad = await call(env, 'POST', '/api/marketplace/listings/lst_1/reviews', 'tok_shopper', { rating: 9 });
  assert.equal(bad.status, 400, bad.raw);
  const pub = await call(env, 'GET', '/api/marketplace/listings/lst_1/reviews');
  assert.equal(pub.status, 200, pub.raw);
});

test('a database missing the reviews table answers 503 SCHEMA_MIGRATION_REQUIRED, not a generic 500', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'vendor_a', token: 'tok_vendor' });
  seedOwnerBusiness(sqlite, { uid: 'shopper_b', token: 'tok_shopper' });
  const cols = sqlite.prepare('PRAGMA table_info(vendor_listings)').all() as Array<{ name: string; notnull: number; dflt_value: unknown }>;
  const values: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.name === 'id') values[c.name] = 'lst_2';
    else if (c.name === 'vendor_uid') values[c.name] = 'vendor_a';
    else if (c.notnull && c.dflt_value === null) values[c.name] = /price|qty|units|stock|count/.test(c.name) ? 1 : 'x';
  }
  const names = Object.keys(values);
  sqlite.prepare(`INSERT INTO vendor_listings (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...(names.map((n) => values[n]) as never[]));
  sqlite.exec('DROP TABLE marketplace_product_reviews');
  const res = await call(env, 'POST', '/api/marketplace/listings/lst_2/reviews', 'tok_shopper', { rating: 4 });
  assert.equal(res.status, 503, res.raw);
  assert.ok(res.raw.includes('SCHEMA_MIGRATION_REQUIRED'), res.raw);
});
