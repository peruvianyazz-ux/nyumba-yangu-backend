import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import {
  GeminiInteractionsProvider,
  IotaProviderError,
  createIotaProvider,
} from '../worker/modules/iota/provider.ts';
import { getToolsForExperience } from '../worker/modules/iota/tools.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(st.bound as never[])) as { changes?: number };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function createTestEnv(overrides: Record<string, unknown> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    ENVIRONMENT: 'test',
    DB: createSqliteD1Adapter(sqlite),
    GEMINI_API_KEY: 'test-gemini-key',
    IOTA_GEMINI_MODEL: 'gemini-2.5-flash',
    ...overrides,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedUserAndSession(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role: string;
    admin?: number;
    vendorProfile?: string | null;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.admin ?? 0,
      opts.role,
      opts.vendorProfile ?? null,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'iota-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);
}

async function reqJson<T = Record<string, unknown>>(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  urlPath: string,
  opts: { token?: string; experience?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.experience) {
    headers['x-iota-experience'] = opts.experience;
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://maze.test${urlPath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

test('GeminiInteractionsProvider formats REST request and parses steps', async () => {
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  const provider = new GeminiInteractionsProvider({
    apiKey: 'secret-ai-studio-key',
    defaultModel: 'gemini-2.5-flash',
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          id: 'int_123',
          steps: [
            {
              type: 'function_call',
              id: 'call_1',
              name: 'search_maze_help',
              arguments: { query: 'sell on credit' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const res = await provider.generateTurn({
    model: 'gemini-2.5-flash',
    systemInstruction: 'You are Iota.',
    input: 'How do I sell on credit?',
    previousInteractionId: 'int_prev',
    tools: [
      {
        name: 'search_maze_help',
        description: 'Search help',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
      },
    ],
  });

  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(capturedHeaders['x-goog-api-key'], 'secret-ai-studio-key');
  assert.equal(capturedBody.previous_interaction_id, 'int_prev');
  assert.equal(res.interactionId, 'int_123');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'search_maze_help');
});

test('createIotaProvider fails closed when GEMINI_API_KEY is missing or provider unsupported', () => {
  assert.throws(
    () => createIotaProvider({} as Parameters<typeof workerApp.fetch>[1]),
    (err: unknown) => err instanceof IotaProviderError && err.code === 'IOTA_NOT_CONFIGURED'
  );
  assert.throws(
    () => createIotaProvider({ IOTA_PROVIDER: 'openai' } as Parameters<typeof workerApp.fetch>[1]),
    (err: unknown) => err instanceof IotaProviderError && err.code === 'IOTA_PROVIDER_NOT_ENABLED'
  );
});

test('role-aware tool registry isolates tools by experience', () => {
  const householdTools = getToolsForExperience('household').map((t) => t.definition.name);
  const businessTools = getToolsForExperience('business').map((t) => t.definition.name);
  const adminTools = getToolsForExperience('platform_admin').map((t) => t.definition.name);

  assert.ok(householdTools.includes('search_maze_help'));
  assert.ok(householdTools.includes('get_household_overview'));
  assert.ok(!householdTools.includes('get_business_summary'));
  assert.ok(!householdTools.includes('get_platform_system_status'));

  assert.ok(businessTools.includes('get_business_summary'));
  assert.ok(businessTools.includes('propose_business_action'));
  assert.ok(!businessTools.includes('get_platform_system_status'));

  assert.ok(adminTools.includes('get_platform_system_status'));
  assert.ok(adminTools.includes('propose_admin_action'));
});

test('Iota Worker routes enforce auth, role isolation, tenant isolation, and approval-gated actions', async () => {
  const { sqlite, env } = createTestEnv();

  seedUserAndSession(sqlite, {
    uid: 'user_a',
    username: 'merchant_a',
    token: 'tok_a',
    role: 'owner',
    vendorProfile: 'biz_a',
  });
  seedUserAndSession(sqlite, {
    uid: 'user_b',
    username: 'merchant_b',
    token: 'tok_b',
    role: 'owner',
    vendorProfile: 'biz_b',
  });
  seedUserAndSession(sqlite, {
    uid: 'admin_1',
    username: 'platform_root',
    token: 'tok_admin',
    role: 'admin',
    admin: 1,
  });

  // 1. Unauthenticated request is rejected
  const unauth = await reqJson(env, 'GET', '/api/v2/iota/status');
  assert.equal(unauth.status, 401);

  // 2. Non-admin cannot access platform_admin experience
  const forbiddenAdmin = await reqJson(env, 'GET', '/api/v2/iota/status', {
    token: 'tok_a',
    experience: 'platform_admin',
  });
  assert.equal(forbiddenAdmin.status, 403);

  // 3. Admin can access platform_admin experience
  const okAdmin = await reqJson<{ iota: { experience: string; configured: boolean } }>(
    env,
    'GET',
    '/api/v2/iota/status',
    { token: 'tok_admin', experience: 'platform_admin' }
  );
  assert.equal(okAdmin.status, 200);
  assert.equal(okAdmin.data.iota.experience, 'platform_admin');
  assert.equal(okAdmin.data.iota.configured, true);

  // 4. Multi-turn chat with tool call -> proposal -> confirmation
  const originalFetch = globalThis.fetch;
  let fetchCallCount = 0;
  globalThis.fetch = (async () => {
    fetchCallCount += 1;
    if (fetchCallCount === 1) {
      return new Response(
        JSON.stringify({
          id: 'int_turn_1',
          steps: [
            {
              type: 'function_call',
              id: 'fc_1',
              name: 'propose_business_action',
              arguments: {
                actionType: 'draft_stock_adjustment',
                title: 'Adjust Sugar 2kg stock by -2',
                summary: 'Record damaged stock write-off of 2 units pending manager confirmation.',
                payload: { skuId: 'sku_sugar_2kg', delta: -2, reason: 'damaged' },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        id: 'int_turn_2',
        steps: [
          {
            type: 'text',
            text: 'I have prepared a draft stock adjustment for Sugar 2kg (-2 units). Please confirm to apply it.',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const chatRes = await reqJson<{
      threadId: string;
      message: {
        content: string;
        pendingActions?: Array<{ id: string; status: string; title: string }>;
      };
    }>(env, 'POST', '/api/v2/iota/chat', {
      token: 'tok_a',
      experience: 'business',
      body: { message: 'Write off 2 damaged units of Sugar 2kg' },
    });

    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.data.threadId);
    assert.equal(chatRes.data.message.pendingActions?.length, 1);
    const proposalId = chatRes.data.message.pendingActions![0].id;
    assert.equal(chatRes.data.message.pendingActions![0].status, 'pending');

    // 5. Tenant B cannot read Tenant A's thread or confirm Tenant A's action
    const crossTenantThread = await reqJson(
      env,
      'GET',
      `/api/v2/iota/threads/${chatRes.data.threadId}`,
      { token: 'tok_b', experience: 'business' }
    );
    assert.equal(crossTenantThread.status, 404);

    const crossTenantConfirm = await reqJson(
      env,
      'POST',
      `/api/v2/iota/actions/${proposalId}/confirm`,
      { token: 'tok_b', experience: 'business', body: {} }
    );
    assert.equal(crossTenantConfirm.status, 404);

    // 6. Tenant A confirms the action
    const confirmRes = await reqJson<{ status: string }>(
      env,
      'POST',
      `/api/v2/iota/actions/${proposalId}/confirm`,
      { token: 'tok_a', experience: 'business', body: {} }
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.status, 'executed');

    // 7. Re-confirming an already decided action is rejected
    const doubleConfirm = await reqJson(
      env,
      'POST',
      `/api/v2/iota/actions/${proposalId}/confirm`,
      { token: 'tok_a', experience: 'business', body: {} }
    );
    assert.equal(doubleConfirm.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Iota enforces action permissions, executes real stock adjustments, and streams SSE responses', async () => {
  const { sqlite, env } = createTestEnv();

  seedUserAndSession(sqlite, {
    uid: 'owner_1',
    username: 'shop_owner',
    token: 'tok_owner',
    role: 'owner',
    vendorProfile: 'biz_shop_1',
  });
  seedUserAndSession(sqlite, {
    uid: 'cashier_1',
    username: 'shop_cashier',
    token: 'tok_cashier',
    role: 'cashier',
    vendorProfile: 'biz_shop_1',
  });

  // Seed a real vendor listing for stock adjustment verification
  sqlite
    .prepare(
      `INSERT INTO vendor_listings (
        id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
        product, category, unit, price, units_remaining, updated
      ) VALUES (?, ?, ?, ?, 'Nairobi', 'Westlands', 'Main St', 'Sugar 2kg', 'Pantry', 'pack', 320, 10, ?)`
    )
    .run('sku_sugar_real', 'biz_shop_1', 'shop_owner', 'Test Shop', new Date().toISOString());

  // 1. Capabilities reflect role permissions
  const ownerStatus = await reqJson<{ iota: { capabilities: Array<{ id: string; allowed: boolean }> } }>(
    env,
    'GET',
    '/api/v2/iota/status',
    { token: 'tok_owner', experience: 'business' }
  );
  const cashierStatus = await reqJson<{ iota: { capabilities: Array<{ id: string; allowed: boolean }> } }>(
    env,
    'GET',
    '/api/v2/iota/status',
    { token: 'tok_cashier', experience: 'business' }
  );
  assert.equal(ownerStatus.data.iota.capabilities.find((c) => c.id === 'adjust_stock')?.allowed, true);
  assert.equal(cashierStatus.data.iota.capabilities.find((c) => c.id === 'adjust_stock')?.allowed, false);

  // 2. Owner streams a chat turn that proposes a real stock adjustment
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    if (fetchCount === 1) {
      return new Response(
        JSON.stringify({
          id: 'int_stream_1',
          steps: [
            {
              type: 'function_call',
              id: 'fc_stock_1',
              name: 'propose_business_action',
              arguments: {
                actionType: 'draft_stock_adjustment',
                title: 'Adjust Sugar 2kg by -3',
                summary: 'Write off 3 damaged packs of Sugar 2kg.',
                payload: { skuId: 'sku_sugar_real', delta: -3, reason: 'damaged' },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        id: 'int_stream_2',
        steps: [
          {
            type: 'text',
            text: 'I prepared the stock adjustment for Sugar 2kg (-3 packs). Confirm to apply.',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const streamReq = new Request('https://maze.test/api/v2/iota/chat/stream', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_owner',
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-iota-experience': 'business',
      },
      body: JSON.stringify({ message: 'Adjust Sugar 2kg stock by -3' }),
    });
    const streamRes = await workerApp.fetch(streamReq, env);
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.headers.get('content-type')?.includes('text/event-stream'));

    const rawSse = await streamRes.text();
    assert.ok(rawSse.includes('event: status'));
    assert.ok(rawSse.includes('event: token'));
    assert.ok(rawSse.includes('event: done'));

    // Extract proposal ID from SSE actions/done payload
    const doneBlock = rawSse
      .split('\n\n')
      .find((b) => b.startsWith('event: done'));
    assert.ok(doneBlock);
    const doneJsonLine = doneBlock!.split('\n').find((l) => l.startsWith('data:'));
    const donePayload = JSON.parse(doneJsonLine!.slice(5).trim()) as {
      message: { pendingActions: Array<{ id: string }>; followUpSuggestions: string[] };
    };
    const proposalId = donePayload.message.pendingActions[0].id;
    assert.ok(donePayload.message.followUpSuggestions.length > 0);

    // 3. Cashier in same tenant CANNOT confirm stock adjustment (403 Forbidden)
    const cashierConfirm = await reqJson(
      env,
      'POST',
      `/api/v2/iota/actions/${proposalId}/confirm`,
      { token: 'tok_cashier', experience: 'business', body: {} }
    );
    assert.equal(cashierConfirm.status, 403);

    // 4. Owner confirms and the real D1 row is updated (10 -> 7)
    const ownerConfirm = await reqJson<{
      status: string;
      result: { appliedToDatabase: boolean; previousUnits: number; nextUnits: number };
    }>(env, 'POST', `/api/v2/iota/actions/${proposalId}/confirm`, {
      token: 'tok_owner',
      experience: 'business',
      body: {},
    });
    assert.equal(ownerConfirm.status, 200);
    assert.equal(ownerConfirm.data.status, 'executed');
    assert.equal(ownerConfirm.data.result.appliedToDatabase, true);
    assert.equal(ownerConfirm.data.result.previousUnits, 10);
    assert.equal(ownerConfirm.data.result.nextUnits, 7);

    const dbRow = sqlite
      .prepare('SELECT units_remaining FROM vendor_listings WHERE id = ?')
      .get('sku_sugar_real') as { units_remaining: number };
    assert.equal(dbRow.units_remaining, 7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
