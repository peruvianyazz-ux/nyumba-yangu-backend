import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { cleanFieldValue, fieldsForCategory, STANDARD_FIELDS } from '../src/shared/taxonomy/productFields.ts';
import { GLOBAL_TAXONOMY } from '../src/shared/taxonomy/globalTaxonomy.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://fields.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

test('standard fields point at real categories and follow them down', () => {
  const known = new Set(GLOBAL_TAXONOMY.categories.map((c) => c[0]));
  assert.deepEqual(STANDARD_FIELDS.filter((f) => !known.has(f.category_id)), []);
  assert.equal(new Set(STANDARD_FIELDS.map((f) => f.id)).size, STANDARD_FIELDS.length);
  assert.ok(fieldsForCategory('shp.flour-cereals-and-grains.flour.maize').some((f) => f.label === 'Net weight'));
  assert.throws(() => cleanFieldValue({ id: 'd', category_id: 'x', label: 'Day', type: 'date' }, '2026-02-30'), /real date/);
  assert.throws(() => cleanFieldValue({ id: 'n', category_id: 'x', label: 'N', type: 'number' }, '-1'), /number/);
});

test('every business type has fields, and a business field of the same name wins', () => {
  const departments = GLOBAL_TAXONOMY.categories.filter((c) => c[1] && c[0].split('.').length === 2).map((c) => c[0]);
  const bare = departments.filter((d) => !STANDARD_FIELDS.some((f) => f.category_id === d || f.category_id.startsWith(`${d}.`)));
  assert.deepEqual(bare, []);
  for (const [id] of GLOBAL_TAXONOMY.categories) {
    const labels = fieldsForCategory(id).map((f) => f.label);
    assert.equal(new Set(labels).size, labels.length, id);
  }
  assert.ok(STANDARD_FIELDS.some((f) => f.id === 'std.flour-cereals-and-grains.net-weight'), 'retail ids are stored with values');
  assert.ok(fieldsForCategory('agr.crop-protection.herbicides').some((f) => f.label === 'PCPB registration number'));
  assert.ok(STANDARD_FIELDS.every((f) => !f.required));
  const own = { id: 'own.1', category_id: 'phm.prescription-medicines', label: 'strength', type: 'text' as const };
  const fields = fieldsForCategory('phm.prescription-medicines.antibiotics', [own]);
  assert.deepEqual(fields.filter((f) => f.label.toLowerCase() === 'strength').map((f) => f.id), ['own.1']);
});

test('fields are checked, kept per business, and follow the product category', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const uid of ['a', 'b', 'adm']) seedOwnerBusiness(sqlite, { uid, token: `tok_${uid}` });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'a'").run(JSON.stringify({ business_type: 'Shopping' }));
  await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {});
  const rice = 'shp.flour-cereals-and-grains.rice';
  await call(env, 'PUT', '/api/v2/business/taxonomy/assignments', 'tok_a', { sku_ids: ['s1'], category_id: rice });
  const F = '/api/v2/business/fields';
  const save = (token: string, sku: string, values: Record<string, unknown>) => call(env, 'PUT', `${F}/values`, token, { sku_id: sku, values });

  const made = await call(env, 'POST', F, 'tok_a', { category_id: rice, label: 'Grade', type: 'choice', options: ['A', 'B'], required: true });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const grade = made.json.id as string;
  const weight = 'std.flour-cereals-and-grains.net-weight';
  assert.equal((await save('tok_a', 's1', { [weight]: '2000', [grade]: 'A' })).status, 200);
  assert.equal((await save('tok_a', 's1', { [grade]: 'C' })).json.error.code, 'INVALID_VALUE');
  assert.equal((await save('tok_a', 's1', { [grade]: '' })).json.error.code, 'REQUIRED_FIELD');
  assert.equal((await save('tok_a', 's2', { [weight]: '1' })).json.error.code, 'NO_CATEGORY');
  assert.equal((await save('tok_b', 's1', { [weight]: '1' })).json.error.code, 'NO_CATEGORY');
  assert.deepEqual((await call(env, 'GET', F, 'tok_b')).json, { fields: [], values: [] });
  await call(env, 'DELETE', `${F}/${grade}`, 'tok_b');
  assert.equal((await call(env, 'GET', F, 'tok_a')).json.fields.length, 1);
  assert.equal((await save('tok_a', 's1', { [weight]: '' })).status, 200);
  await call(env, 'DELETE', `${F}/${grade}`, 'tok_a');
  const after = (await call(env, 'GET', F, 'tok_a')).json;
  assert.equal(after.fields.length, 0);
  assert.deepEqual(after.values, [{ sku_id: 's1', field_id: grade, value: 'A' }]);
});
