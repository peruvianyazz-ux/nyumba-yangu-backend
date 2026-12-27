import assert from 'node:assert/strict';
import test from 'node:test';
import { inflate } from 'pako';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, type TestEnv } from './helpers/twoBusiness.ts';

async function call(env: TestEnv, method: string, path: string, token: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web', Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://stock.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const RICE = 'shp.flour-cereals-and-grains.rice';
const STK = '/api/v2/warehouse/stocktakes';

test('a shop that never upgraded can count stock, and its sales record categories', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['adm', 'tok_adm']]) seedOwnerBusiness(sqlite, { uid, token });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  // Real shops that never upgraded are in 'json' mode; the shared helper seeds 'tables'.
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);

  const added = await call(env, 'POST', '/api/business/skus/bulk', 'tok_a', {
    upserts: [{ name: 'Rice 1kg', category: 'Shopping', unit: 'pcs', cost_price: 100, sell_price: 150, units_remaining: 10 }],
  });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  const state = async () => {
    const row = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_a') as { payload: string };
    return JSON.parse(row.payload.startsWith('Z:') ? new TextDecoder().decode(inflate(Buffer.from(row.payload.slice(2), 'base64'))) : row.payload);
  };
  const skuId = (await state()).skus[0].id as string;
  assert.equal((await call(env, 'PUT', '/api/v2/business/taxonomy/assignments', 'tok_a', { sku_ids: [skuId], category_id: RICE })).status, 200);

  const sell = (qty: number) =>
    call(env, 'POST', '/api/business/sales', 'tok_a', { items: [{ sku_id: skuId, qty, unit_price: 150 }], channel: 'manual', payment_method: 'cash' });
  const sold = await sell(1);
  assert.equal(sold.status, 200, JSON.stringify(sold.json));
  const sale = (await state()).sales[0];
  assert.equal(sale.category_name, 'Rice', JSON.stringify(sale));
  assert.equal(sale.category_id, RICE);

  const made = await call(env, 'POST', STK, 'tok_a', { sku_ids: [skuId], blind_count: false, idempotency_key: 'stk-create-1' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.session.lines[0].system_qty, 9);
  const id = made.json.session.id as string;
  const step = async (path: string, token: string, body: Record<string, unknown>) => {
    const res = await call(env, 'POST', `${STK}/${id}/${path}`, token, body);
    assert.ok(res.status < 300, `${path} ${JSON.stringify(res.json)}`);
    return res.json;
  };
  await step('counts', 'tok_a', { idempotency_key: 'stk-count-1', counts: [{ sku_id: skuId, counted_qty: 7 }] });
  await step('submit-review', 'tok_a', { idempotency_key: 'stk-review-1' });
  // Maker-checker: the person who submitted cannot approve.
  sqlite.prepare("UPDATE stocktake_sessions SET requested_by = 'counter' WHERE id = ?").run(id);
  await step('approve', 'tok_a', { idempotency_key: 'stk-approve-1' });
  // A sale between approval and posting must not be lost.
  assert.equal((await sell(2)).status, 200);
  await step('post', 'tok_a', { idempotency_key: 'stk-post-0001' });

  assert.equal((await state()).skus[0].units_remaining, 5);
  assert.equal((await call(env, 'POST', `${STK}/${id}/post`, 'tok_a', { idempotency_key: 'stk-post-0001' })).status, 200);
  assert.equal((await state()).skus[0].units_remaining, 5);
  assert.equal((sqlite.prepare('SELECT state_mode FROM vendor_states WHERE uid = ?').get('biz_a') as { state_mode: string }).state_mode, 'json');
  assert.equal((sqlite.prepare('SELECT qty_delta FROM inventory_movements WHERE reference_id = ?').get(id) as { qty_delta: number }).qty_delta, -2);
});

test('moving a product keeps past sales where they were; returns follow their sale and purchases are recorded', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  for (const [uid, token] of [['biz_a', 'tok_a'], ['adm', 'tok_adm']]) seedOwnerBusiness(sqlite, { uid, token });
  sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'adm'").run();
  sqlite.prepare("UPDATE vendor_states SET state_mode = 'json' WHERE uid = 'biz_a'").run();
  sqlite.prepare("UPDATE users SET vendor_profile = ? WHERE uid = 'biz_a'").run(JSON.stringify({ business_type: 'Shopping' }));
  assert.equal((await call(env, 'POST', '/api/v2/admin/taxonomy/publish', 'tok_adm', {})).status, 200);
  await call(env, 'POST', '/api/business/skus/bulk', 'tok_a', {
    upserts: [{ name: 'Rice 1kg', category: 'Shopping', unit: 'pcs', cost_price: 100, sell_price: 150, units_remaining: 10 }],
  });
  const state = () => {
    const row = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_a') as { payload: string };
    return JSON.parse(row.payload.startsWith('Z:') ? new TextDecoder().decode(inflate(Buffer.from(row.payload.slice(2), 'base64'))) : row.payload);
  };
  const skuId = state().skus[0].id as string;
  const file = (category_id: string) =>
    call(env, 'PUT', '/api/v2/business/taxonomy/assignments', 'tok_a', { sku_ids: [skuId], category_id });
  assert.equal((await file(RICE)).status, 200);
  const sold = await call(env, 'POST', '/api/business/sales', 'tok_a', { items: [{ sku_id: skuId, qty: 1, unit_price: 150 }], channel: 'manual', payment_method: 'cash' });
  assert.equal(sold.status, 200, JSON.stringify(sold.json));
  const original = state().sales[0];

  assert.equal((await file('shp.flour-cereals-and-grains')).status, 200);
  const returned = await call(env, 'POST', '/api/business/etims/credit-note', 'tok_a', { sale_id: original.id });
  assert.ok(returned.status < 300, JSON.stringify(returned.json));
  const bought = await call(env, 'POST', '/api/business/restocks', 'tok_a', {
    items: [{ sku_id: skuId, item_name: 'Rice 1kg', supplier: 'Mwea', category: 'Shopping', qty: 3, unit_cost: 100 }],
  });
  assert.ok(bought.status < 300, JSON.stringify(bought.json));

  const after = state();
  const back = after.sales.find((s: { rcpt_ty_cd?: string }) => s.rcpt_ty_cd === 'R');
  assert.equal(after.sales.find((s: { id: string }) => s.id === original.id).category_name, 'Rice');
  assert.equal(back.category_name, 'Rice');
  assert.equal(back.tax_amount, original.tax_amount);
  assert.equal(after.restocks[0].category_name, 'Flour, cereals and grains');
});
