import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://brands.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const B = '/api/v2/business/brands';
const ADMIN = '/api/v2/admin/brands/requests';

test('a temporary brand is verified later without losing its products', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const uid of ['a', 'b', 'adm']) seedOwnerBusiness(sqlite, { uid, token: `tok_${uid}` });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();

  const made = await call(env, 'POST', B, 'tok_a', { name: '  Brookside ' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.brand.status, 'TEMPORARY');
  const id = made.json.brand.id as string;
  assert.equal((await call(env, 'POST', B, 'tok_a', { name: 'BROOKSIDE' })).json.brand.id, id);
  assert.equal((await call(env, 'PUT', `${B}/assignments`, 'tok_a', { sku_ids: ['s1', 's2'], brand_id: id })).status, 200);

  // Another business can neither use nor see it.
  assert.equal((await call(env, 'PUT', `${B}/assignments`, 'tok_b', { sku_ids: ['s1'], brand_id: id })).status, 404);
  assert.equal((await call(env, 'POST', `${B}/${id}/verify`, 'tok_b')).status, 404);
  assert.deepEqual((await call(env, 'GET', B, 'tok_b')).json, { brands: [], assignments: [] });

  assert.equal((await call(env, 'POST', `${B}/${id}/verify`, 'tok_a')).status, 200);
  assert.equal((await call(env, 'POST', `${B}/${id}/verify`, 'tok_a')).status, 409);
  assert.equal((await call(env, 'GET', ADMIN, 'tok_a')).status, 403);
  const requestId = (await call(env, 'GET', ADMIN, 'tok_adm')).json.requests[0].request_id;
  const done = await call(env, 'POST', `${ADMIN}/${requestId}`, 'tok_adm', { action: 'approve', name: 'Brookside Dairy' });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal((await call(env, 'POST', `${ADMIN}/${requestId}`, 'tok_adm', { action: 'reject' })).status, 404);

  const after = (await call(env, 'GET', B, 'tok_a')).json;
  assert.deepEqual(after.brands, [{ id, name: 'Brookside', status: 'VERIFIED' }]);
  assert.equal(after.assignments.length, 2);
  // Another seller typing either spelling gets the verified brand.
  for (const name of ['brookside', 'Brookside Dairy']) {
    assert.equal((await call(env, 'POST', B, 'tok_b', { name })).json.brand.status, 'VERIFIED', name);
  }
});
