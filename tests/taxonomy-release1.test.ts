import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';
import { GLOBAL_TAXONOMY, validateTaxonomy } from '../src/shared/taxonomy/globalTaxonomy.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://tax.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

test('the standard category list is well formed for all 21 business types', () => {
  assert.deepEqual(validateTaxonomy(), []);
  assert.equal(new Set(GLOBAL_TAXONOMY.categories.map((r) => r[2])).size, 21);
  const broken = { categories: [['a', 'missing', 'Shopping', 'A', 1, null, null]], aliases: [] } as typeof GLOBAL_TAXONOMY;
  assert.ok(validateTaxonomy(broken).some((p) => p.startsWith('broken parent')));
});

test('a platform admin publishes once; businesses read only their own type; published rows cannot change', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  seedOwnerBusiness(sqlite, { uid: 'biz_b', token: 'tok_b' });
  seedOwnerBusiness(sqlite, { uid: 'adm', token: 'tok_adm' });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_b'").run(JSON.stringify({ business_type: 'Pharmacy & Chemists' }));

  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  const empty = await call(env, 'GET', '/api/v2/business/taxonomy/categories', 'tok_a');
  assert.equal(empty.status, 200, JSON.stringify(empty.json));
  assert.equal(empty.json.published, false);

  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_a', {})).status, 403);
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', undefined, {})).status, 401);

  const first = await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {});
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.published, true);
  assert.equal(first.json.version, 'v2');
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  const shop = await call(env, 'GET', '/api/v2/business/taxonomy/categories', 'tok_a');
  const chemist = await call(env, 'GET', '/api/v2/business/taxonomy/categories', 'tok_b');
  const expected = (v: string) => GLOBAL_TAXONOMY.categories.filter((r) => r[2] === v).length;
  assert.equal(shop.json.categories.length, expected('Shopping'));
  assert.equal(chemist.json.categories.length, expected('Pharmacy & Chemists'));
  assert.ok(chemist.json.categories.every((c: { id: string }) => c.id.startsWith('phm.')));
  assert.ok(shop.json.categories.some((c: { aliases: string[] }) => c.aliases.includes('ndengu')));
  const freshMilk = shop.json.categories.find((c: { id: string }) => c.id === 'shp.dairy-and-eggs.fresh-milk');
  assert.ok(freshMilk?.aliases.includes('maziwa fresh'));
  assert.ok(freshMilk?.aliases.includes('pasteurised milk'));
  assert.equal((await call(env, 'GET', '/api/v2/business/taxonomy/categories')).status, 401);

  assert.throws(() => sqlite.prepare("UPDATE category_translations SET display_name = 'x'").run(), /immutable/);
  assert.throws(() => sqlite.prepare('DELETE FROM taxonomy_category_revisions').run(), /immutable/);
  assert.throws(() => sqlite.prepare('DELETE FROM taxonomy_versions').run(), /immutable/);
});
