import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';
import { buildPublicProfile, validateProfilePage } from '../src/shared/orgRegistry/index.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://maze-a3.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const raw = await res.text();
  let json: Record<string, any> = {};
  try { json = JSON.parse(raw); } catch { /* not json */ }
  return { status: res.status, raw, json };
}

function setup() {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  seedOwnerBusiness(sqlite, { uid: 'biz_b', token: 'tok_b' });
  return { sqlite, env };
}
const PAGE = { slug: 'Acme-Hardware', headline: 'Acme Hardware', tagline: 'Everything for the builder', about: 'Family run since 1998.',
  theme: { accent: '#c94f03', surface: '#ffffff' }, sections: ['about', 'hours'], public_fields: ['headline', 'tagline', 'about', 'theme', 'sections'], published: true };

test('owner saves a page and the public endpoint returns only the public fields', async () => {
  const { env } = setup();
  assert.equal((await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', PAGE)).status, 200);
  const pub = await call(env, 'GET', '/api/v2/business/acme-hardware/public');
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.json.page, { slug: 'acme-hardware', headline: 'Acme Hardware', tagline: 'Everything for the builder',
    about: 'Family run since 1998.', theme: { accent: '#C94F03', surface: '#FFFFFF' }, sections: ['about', 'hours'] });
});

test('public endpoint leaks nothing private: unlisted fields, ids, other columns', async () => {
  const { env } = setup();
  await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', { ...PAGE, public_fields: ['headline'] });
  const pub = await call(env, 'GET', '/api/v2/business/acme-hardware/public');
  assert.deepEqual(pub.json.page, { slug: 'acme-hardware', headline: 'Acme Hardware' });
  for (const secret of ['biz_a', 'tok_a', 'business_id', 'about', 'Family run', 'public_fields', 'updated_at']) {
    assert.ok(!pub.raw.includes(secret), `leaked ${secret}`);
  }
});

test('unpublished pages and suspended businesses are not public; unknown slug is 404', async () => {
  const { sqlite, env } = setup();
  await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', { ...PAGE, published: false });
  assert.equal((await call(env, 'GET', '/api/v2/business/acme-hardware/public')).status, 404);
  await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', PAGE);
  assert.equal((await call(env, 'GET', '/api/v2/business/acme-hardware/public')).status, 200);
  sqlite.prepare("UPDATE businesses SET status = 'SUSPENDED' WHERE id = 'biz_a'").run();
  assert.equal((await call(env, 'GET', '/api/v2/business/acme-hardware/public')).status, 404);
  assert.equal((await call(env, 'GET', '/api/v2/business/nope/public')).status, 404);
});

test('tenant isolation: business B cannot take or overwrite A address; each edits only its own page', async () => {
  const { sqlite, env } = setup();
  await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', PAGE);
  const clash = await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_b', { ...PAGE, headline: 'Bee' });
  assert.equal(clash.status, 409);
  assert.ok(clash.raw.includes('SLUG_TAKEN'), clash.raw);
  assert.equal((await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_b', { ...PAGE, slug: 'bee-shop', headline: 'Bee' })).status, 200);
  const a = sqlite.prepare("SELECT headline, slug FROM business_profile_pages WHERE business_id = 'biz_a'").get() as { headline: string; slug: string };
  assert.deepEqual({ ...a }, { headline: 'Acme Hardware', slug: 'acme-hardware' });
  const mineB = await call(env, 'GET', '/api/v2/business/profile-page', 'tok_b');
  assert.equal(mineB.json.page.slug, 'bee-shop');
});

test('editor needs a session and permission; bad input is rejected', async () => {
  const { env } = setup();
  assert.equal((await call(env, 'PUT', '/api/v2/business/profile-page', undefined, PAGE)).status, 401);
  assert.equal((await call(env, 'GET', '/api/v2/business/profile-page')).status, 401);
  const bad = async (patch: Record<string, unknown>) => (await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', { ...PAGE, ...patch })).status;
  assert.equal(await bad({ slug: 'admin' }), 400);
  assert.equal(await bad({ slug: 'x' }), 400);
  assert.equal(await bad({ theme: { accent: 'red' } }), 400);
  assert.equal(await bad({ sections: ['payroll'] }), 400);
  assert.equal(await bad({ public_fields: ['owner_uid'] }), 400);
  assert.equal(await bad({ slug: '' }), 400); // published without an address
});

test('pure helpers: html is not special-cased but control characters are stripped and lengths capped', () => {
  const v = validateProfilePage({ ...PAGE, headline: 'A\u0000B'.padEnd(200, 'x') });
  assert.ok(v.ok && v.value.headline.length === 80 && !v.value.headline.includes('\u0000'));
  assert.deepEqual(buildPublicProfile({ slug: 's', headline: '  ', tagline: null, about: null, theme_json: '{}', sections_json: '[]', public_fields_json: '["headline","tagline"]' }), { slug: 's' });
  assert.deepEqual(buildPublicProfile({ slug: 's', headline: 'h', tagline: null, about: null, theme_json: 'not json', sections_json: '[', public_fields_json: 'nope' }), { slug: 's' });
});
