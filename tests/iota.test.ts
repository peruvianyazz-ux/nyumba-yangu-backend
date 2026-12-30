import assert from 'node:assert/strict';
import test from 'node:test';

import workerApp from '../worker/index.ts';
import { signStaffHeaders, seedTestStaff } from './helpers/staffHeaders.ts';
import { createTwoBusinessEnv, seedOwnerBusiness, sha256Hex, type TestEnv } from './helpers/twoBusiness.ts';

/** A stand-in for Gemini: each scripted entry is the `steps` of one response. */
function fakeModel(script: unknown[][]) {
  const requests: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    assert.match(String(input), /generativelanguage\.googleapis\.com\/v1beta\/interactions$/);
    requests.push(JSON.parse(String(init!.body)));
    const steps = script.shift() || [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }];
    return new Response(JSON.stringify({ status: 'completed', steps }), { status: 200 });
  }) as typeof fetch;
  return { requests, script, restore: () => void (globalThis.fetch = real) };
}

const say = (text: string) => [{ type: 'model_output', content: [{ type: 'text', text }] }];
const call = (name: string, args: unknown = {}) => [
  { type: 'thought', signature: 'sig' },
  { type: 'function_call', id: `call_${name}`, name, arguments: args },
];

function setup(extra: Record<string, string> = {}) {
  const { sqlite, env } = createTwoBusinessEnv();
  Object.assign(env as object, { GEMINI_API_KEY: 'test-key', ...extra });
  seedOwnerBusiness(sqlite, { uid: 'shop_a', token: 'token_a' });
  seedOwnerBusiness(sqlite, { uid: 'shop_b', token: 'token_b' });
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite
    .prepare(
      `INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, approved, email, email_verified, pending, created, created_ts)
       VALUES ('home', 'home', 'salt', 100000, 'hash', 0, 'consumer', 1, 1, 'home@example.test', 1, 0, ?, ?)`
    )
    .run(nowIso, nowSec);
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, 's_home', 'home', ?, 'test', ?, ?)`
    )
    .run(sha256Hex('token_home'), nowSec + 3600, nowIso, nowIso);
  return { sqlite, env };
}

async function send(env: TestEnv, token: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers = await signStaffHeaders(env, {
    authorization: `Bearer ${token}`,
    Authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    ...extra,
  });
  delete headers.authorization;
  const res = await workerApp.fetch(
    new Request(`https://maze.test${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }),
    env
  );
  return { status: res.status, json: (await res.json()) as any };
}

const toolNames = (request: any) => (request.tools || []).map((tool: any) => tool.name).sort();

test('each role gets its own assistant and tools, and data stays off until switched on', async () => {
  const { sqlite, env } = setup();
  const model = fakeModel([]);
  try {
    assert.deepEqual((await send(env, 'token_a', 'GET', '/api/iota')).json.modes, ['business', 'household']);
    assert.deepEqual((await send(env, 'token_home', 'GET', '/api/iota')).json.modes, ['household']);

    await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'What did I sell?' });
    assert.deepEqual(toolNames(model.requests[0]), ['search_help']);
    assert.equal(model.requests[0].store, false);

    assert.equal((await send(env, 'token_home', 'POST', '/api/iota/chat', { message: 'hi', mode: 'business' })).status, 403);
    assert.equal((await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'hi', mode: 'admin' })).status, 403);

    sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'shop_b'").run();
    assert.deepEqual((await send(env, 'token_b', 'GET', '/api/iota')).json.modes, ['admin', 'household']);
    (env as any).IOTA_DATA_ACCESS = 'on';
    model.script.push(call('platform_overview'), say('Three accounts.'));
    await send(env, 'token_b', 'POST', '/api/iota/chat', { message: 'How many accounts?' });
    const counts = model.requests.at(-1).input.find((step: any) => step.type === 'function_result').result[0].text;
    assert.match(counts, /"vendors_count":1/);
    assert.doesNotMatch(counts, /shop_a|@example/);
    delete (env as any).IOTA_DATA_ACCESS;

    (env as any).IOTA_DATA_ACCESS = 'on';
    await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'What did I sell?' });
    assert.deepEqual(toolNames(model.requests.at(-1)), ['find_products', 'low_stock', 'sales_summary', 'search_help']);

    seedTestStaff(sqlite, { businessId: 'shop_a', staffId: 'st_cash', role: 'cashier' });
    const staff = { 'x-staff-id': 'st_cash' };
    assert.deepEqual((await send(env, 'token_a', 'GET', '/api/iota', undefined, staff)).json.modes, ['business']);
    await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'Profit today?' }, staff);
    assert.ok(!toolNames(model.requests.at(-1)).includes('sales_summary'), 'a cashier has no reports');
    assert.equal((await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'x', mode: 'household' }, staff)).status, 403);
  } finally {
    model.restore();
    sqlite.close();
  }
});

test('conversations are private to their owner and tool results go back to the model', async () => {
  const { sqlite, env } = setup({ IOTA_DATA_ACCESS: 'on' });
  const model = fakeModel([call('find_products', { query: 'sugar' }), say('You have 7 bags.')]);
  try {
    sqlite.prepare("UPDATE vendor_states SET payload = ? WHERE uid = 'shop_a'").run(
      JSON.stringify({
        skus: [{ id: 'p1', name: 'Sugar 1kg', sku_code: 'S1', units_remaining: 7, reorder_level: 2, sell_price: 180, cost_price: 150 }],
        sales: [],
      })
    );
    const first = await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'How much sugar?' });
    assert.equal(first.json.reply, 'You have 7 bags.');
    const sentBack = model.requests[1].input;
    assert.ok(sentBack.some((step: any) => step.type === 'thought' && step.signature === 'sig'));
    assert.match(sentBack.find((step: any) => step.type === 'function_result').result[0].text, /Sugar 1kg/);

    const id = first.json.conversation_id;
    assert.equal((await send(env, 'token_a', 'GET', `/api/iota/conversations/${id}`)).json.messages.length, 2);
    for (const [method, path, body] of [
      ['GET', `/api/iota/conversations/${id}`],
      ['DELETE', `/api/iota/conversations/${id}`],
      ['POST', '/api/iota/chat', { conversation_id: id, message: 'show me' }],
    ] as const) {
      assert.equal((await send(env, 'token_b', method, path, body)).status, 404);
    }
    seedTestStaff(sqlite, { businessId: 'shop_a', staffId: 'st_mgr', role: 'manager' });
    assert.equal(
      (await send(env, 'token_a', 'GET', `/api/iota/conversations/${id}`, undefined, { 'x-staff-id': 'st_mgr' })).status,
      404
    );
  } finally {
    model.restore();
    sqlite.close();
  }
});

test('a proposed action runs once, only after its owner confirms it', async () => {
  const { sqlite, env } = setup();
  const model = fakeModel([call('propose_shopping_item', { product: 'Milk', qty: 2 }), say('Please confirm.')]);
  try {
    const reply = await send(env, 'token_home', 'POST', '/api/iota/chat', { message: 'Add 2 milk' });
    const [action] = reply.json.actions;
    assert.equal(action.status, 'pending');
    const list = async () =>
      (await send(env, 'token_home', 'POST', '/api/sync', { changes: [] })).json.data?.shopping_items || [];
    assert.equal((await list()).length, 0);

    assert.equal((await send(env, 'token_a', 'POST', `/api/iota/actions/${action.id}/confirm`, {})).status, 409);
    const done = await send(env, 'token_home', 'POST', `/api/iota/actions/${action.id}/confirm`, {});
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal((await send(env, 'token_home', 'POST', `/api/iota/actions/${action.id}/confirm`, {})).status, 409);
    const items = await list();
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].product, items[0].qty], ['Milk', 2]);
  } finally {
    model.restore();
    sqlite.close();
  }
});

test('requests are rate limited, and Iota stays off without a key', async () => {
  const { sqlite, env } = setup();
  const model = fakeModel([]);
  try {
    for (let i = 0; i < 8; i += 1) {
      assert.equal((await send(env, 'token_home', 'POST', '/api/iota/chat', { message: `n${i}` })).status, 200);
    }
    assert.equal((await send(env, 'token_home', 'POST', '/api/iota/chat', { message: 'again' })).status, 429);
    assert.equal(model.requests.length, 8);
    assert.equal((await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'other person' })).status, 200);
    assert.equal((await send(env, 'nobody', 'POST', '/api/iota/chat', { message: 'x' })).status, 401);

    delete (env as any).GEMINI_API_KEY;
    assert.equal((await send(env, 'token_a', 'GET', '/api/iota')).json.enabled, false);
    assert.equal((await send(env, 'token_a', 'POST', '/api/iota/chat', { message: 'x' })).status, 503);
  } finally {
    model.restore();
    sqlite.close();
  }
});

test('an answer streams in pieces, keeps tool steps intact, and is logged without its content', async () => {
  const { sqlite, env } = setup({ IOTA_DATA_ACCESS: 'on' });
  const real = globalThis.fetch;
  const requests: any[] = [];
  const sse = (events: object[]) =>
    new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n');
  const done = {
    event_type: 'interaction.completed',
    interaction: { status: 'completed', usage: { total_input_tokens: 11, total_output_tokens: 5, total_thought_tokens: 2 } },
  };
  const script = [
    sse([
      { event_type: 'step.start', index: 0, step: { type: 'thought' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'sig' } },
      { event_type: 'step.stop', index: 0 },
      { event_type: 'step.start', index: 1, step: { type: 'function_call', id: 'c1', name: 'find_products', arguments: {} } },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"query":' } },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '"secretword"}' } },
      { event_type: 'step.stop', index: 1 },
      done,
    ]),
    sse([
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'None ' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'found.' } },
      { event_type: 'step.stop', index: 0 },
      done,
    ]),
  ];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init!.body)));
    return script.shift() || sse([{ event_type: 'step.start', index: 0, step: { type: 'model_output' } }]);
  }) as typeof fetch;
  try {
    const ask = async (message: string) => {
      const res = await workerApp.fetch(
        new Request('https://maze.test/api/iota/chat', {
          method: 'POST',
          headers: { Authorization: 'Bearer token_a', 'content-type': 'application/json' },
          body: JSON.stringify({ message, stream: true }),
        }),
        env
      );
      assert.match(res.headers.get('content-type')!, /event-stream/);
      return res.text();
    };
    const text = await ask('Do I stock secretword?');
    assert.match(text, /event: delta\ndata: \{"text":"None "\}[\s\S]*event: done\ndata: .*"reply":"None found\."/);
    assert.equal(requests[0].stream, true);
    assert.equal(requests[1].input.find((step: any) => step.type === 'thought').signature, 'sig');
    assert.deepEqual(requests[1].input.find((step: any) => step.type === 'function_call').arguments, { query: 'secretword' });

    const rows = sqlite.prepare('SELECT * FROM iota_events ORDER BY id').all() as any[];
    assert.deepEqual(
      rows.map((row) => [row.kind, row.ok, row.input_tokens]),
      [['model', 1, 11], ['tool', 1, null], ['model', 1, 11]]
    );
    assert.doesNotMatch(JSON.stringify(rows), /secretword|None found/);

    // An answer that stops half way is reported, logged and not saved.
    assert.match(await ask('again'), /event: error/);
    assert.equal((sqlite.prepare('SELECT ok, error FROM iota_events ORDER BY id DESC').get() as any).error, 'http_502');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM iota_messages').get() as any).n, 2);

    sqlite.prepare("UPDATE users SET admin = 1 WHERE uid = 'shop_b'").run();
    assert.equal((await send(env, 'token_a', 'GET', '/api/iota/usage')).status, 403);
    const usage = (await send(env, 'token_b', 'GET', '/api/iota/usage')).json.usage;
    assert.equal(usage.find((row: any) => row.name === 'find_products').calls, 1);
  } finally {
    globalThis.fetch = real;
    sqlite.close();
  }
});
