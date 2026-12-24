import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';
import { readableShade, brandCssVars } from '../src/shared/orgRegistry/branding.ts';

async function call(env: TestEnv, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://brand.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const PAGE = {
  slug: 'brand-shop', company_name: 'Brand Shop', logo: LOGO, about: 'We sell things.',
  colors: ['#112233', '#445566'],
  details: [{ key: 'phone', value: '0700 000000', public: true }, { key: 'email', value: 'private@example.com', public: false }],
  public_fields: ['company_name', 'logo', 'about', 'colors', 'details'], published: true,
};

test('the owner\'s branding reaches the company dashboard and public page, private details excluded', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'biz_a', token: 'tok_a' });
  seedOwnerBusiness(sqlite, { uid: 'biz_b', token: 'tok_b' });
  assert.equal((await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', PAGE)).status, 200);

  const mine = await call(env, 'GET', '/api/business/branding', 'tok_a');
  assert.equal(mine.status, 200, JSON.stringify(mine.json));
  assert.deepEqual(mine.json.branding, {
    company_name: 'Brand Shop', logo: LOGO, description: 'We sell things.', colors: ['#112233', '#445566'],
    details: [{ key: 'phone', value: '0700 000000' }],
  });
  assert.equal(mine.json.actor_role, 'owner');

  const pub = await call(env, 'GET', '/api/v2/business/brand-shop/public');
  assert.equal(pub.json.page.company_name, 'Brand Shop');
  assert.ok(!JSON.stringify(pub.json).includes('private@example.com'));

  // Another business sees none of it, and nobody signed out can read it.
  const other = await call(env, 'GET', '/api/business/branding', 'tok_b');
  assert.ok(!JSON.stringify(other.json).includes('Brand Shop'));
  assert.equal((await call(env, 'GET', '/api/business/branding')).status, 401);

  const bad = async (patch: Record<string, unknown>) => (await call(env, 'PUT', '/api/v2/business/profile-page', 'tok_a', { ...PAGE, ...patch })).status;
  assert.equal(await bad({ colors: ['#111111', '#222222', '#333333', '#444444'] }), 400);
  assert.equal(await bad({ logo: 'data:image/svg+xml;base64,PHN2Zz4=' }), 400);
});

test('light colours are darkened until white text is readable', () => {
  assert.equal(readableShade('#112233'), '#112233');
  assert.notEqual(readableShade('#ffee88'), '#ffee88');
  assert.deepEqual(brandCssVars([]), {});
});
